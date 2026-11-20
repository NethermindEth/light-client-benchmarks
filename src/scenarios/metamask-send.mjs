import { privateKeyToAccount } from 'viem/accounts';
import { hex, soft, sleep, marker } from './common.mjs';

/**
 * Send flow: MetaMask-style transaction preparation (nonce at the latest block number, recipient
 * code check, gas and fee estimation), local signing, eth_sendRawTransaction through the target and
 * receipt polling on both target and reference. Broadcasting requires --broadcast and LCB_SENDER_KEY
 * for the configured testnet sender; otherwise the flow stops after preparation.
 */
export default {
  id: 'metamask-send',
  title: 'Send ETH (prepare, sign, broadcast, confirm)',
  description: 'Nonce, recipient code check, gas and fee estimation as MetaMask does, a viem/ethers-style pending-nonce probe, local signing, eth_sendRawTransaction through the target, then receipt polling on target and reference and a post-inclusion nonce check.',
  async run({ client, reference, cfg, options, state, target }) {
    const w = cfg.wallet;
    const { marks, mark } = marker();
    const notes = [];

    const [chainId, , blockNumber] = await Promise.all([
      soft(client, 'eth_chainId', []),
      soft(client, 'eth_getBalance', [w.sender, 'latest'], { step: 'sender-balance' }),
      soft(client, 'eth_blockNumber', [], { step: 'block-tracker' }),
    ]);
    const block = blockNumber.result ?? 'latest';
    const [nonce, , gas, latest, tip] = await Promise.all([
      soft(client, 'eth_getTransactionCount', [w.sender, block], { step: 'nonce (latest block number)' }),
      soft(client, 'eth_getCode', [w.recipient, block], { step: 'recipient-code-check' }),
      soft(client, 'eth_estimateGas', [{ from: w.sender, to: w.recipient, value: hex(w.sendValueWei) }], { step: 'estimate-gas' }),
      soft(client, 'eth_getBlockByNumber', ['latest', false], { step: 'base-fee' }),
      soft(client, 'eth_maxPriorityFeePerGas', [], { step: 'priority-fee' }),
      soft(client, 'eth_feeHistory', [hex(5), 'latest', [10, 50, 90]], { step: 'fee-history' }),
    ]);
    // viem and ethers prepare transactions with the pending nonce by default.
    const pending = await soft(client, 'eth_getTransactionCount', [w.sender, 'pending'], { step: 'pending-nonce (viem/ethers default)' });
    if (pending.error) notes.push(`pending nonce unsupported: ${pending.error.code} ${pending.error.message}`);
    mark('preparedMs');

    const prepFailures = [chainId, nonce, gas, latest].filter(r => r.error);
    if (prepFailures.length) {
      notes.push(...prepFailures.map(r => `preparation failed: ${r.error.message}`));
      return { metrics: { ...marks, failedRequests: prepFailures.length, broadcast: false }, notes };
    }

    const key = process.env.LCB_SENDER_KEY;
    if (!options.broadcast || !key || target.send === false) {
      notes.push(!options.broadcast ? 'dry run (pass --broadcast to send)' : !key ? 'LCB_SENDER_KEY not set: dry run' : 'target has send disabled: dry run');
      return { metrics: { ...marks, failedRequests: 0, broadcast: false }, notes };
    }
    const account = privateKeyToAccount(key);
    if (account.address.toLowerCase() !== w.sender.toLowerCase()) throw new Error('LCB_SENDER_KEY does not match wallet.sender');
    if (Number(chainId.result) !== cfg.chainId) throw new Error(`refusing to sign: chain ${chainId.result} is not ${cfg.chainId}`);
    if (BigInt(w.sendValueWei) > BigInt(w.maxSendValueWei)) throw new Error('sendValueWei exceeds maxSendValueWei');

    const baseFee = BigInt(latest.result.baseFeePerGas ?? 0);
    const priority = tip.result ? BigInt(tip.result) : 1_000_000_000n;
    const tx = {
      chainId: cfg.chainId, type: 'eip1559', to: w.recipient, value: BigInt(w.sendValueWei),
      nonce: Number(nonce.result), gas: BigInt(gas.result),
      maxPriorityFeePerGas: priority, maxFeePerGas: baseFee * 2n + priority,
    };
    // The target is the system under test: never sign gas or fees it reports beyond the configured caps.
    if (tx.gas > BigInt(w.maxGas)) throw new Error(`refusing to sign: gas ${tx.gas} exceeds maxGas ${w.maxGas}`);
    if (tx.gas * tx.maxFeePerGas > BigInt(w.maxFeeWei)) throw new Error(`refusing to sign: fee cap ${tx.gas * tx.maxFeePerGas} wei exceeds maxFeeWei ${w.maxFeeWei}`);
    const raw = await account.signTransaction(tx);
    mark('signedMs');

    const sent = await soft(client, 'eth_sendRawTransaction', [raw], { step: 'send-raw' });
    mark('sentMs');
    if (sent.error) {
      notes.push(`send failed: ${sent.error.code} ${sent.error.message}`);
      return { metrics: { ...marks, failedRequests: 1, broadcast: true, nonceUsed: tx.nonce }, notes };
    }
    const hash = sent.result;
    state.sentTx = { hash, nonce: tx.nonce, from: w.sender };

    const sentAt = performance.now();
    const found = {};
    const poll = async (rpc, who) => {
      while (performance.now() - sentAt < (options.receiptTimeoutMs ?? 180_000)) {
        const r = await soft(rpc, 'eth_getTransactionReceipt', [hash], { step: `receipt-poll-${who}` });
        if (r.result) {
          found[who] = { ms: Math.round(performance.now() - sentAt), block: Number(r.result.blockNumber), status: r.result.status };
          return;
        }
        await sleep(1000);
      }
    };
    await Promise.all([poll(client, 'target'), reference ? poll(reference, 'reference') : null]);
    mark('confirmedMs');

    let nonceAfter = null;
    if (found.target) {
      const after = await soft(client, 'eth_getTransactionCount', [w.sender, 'latest'], { step: 'nonce-after-inclusion' });
      nonceAfter = after.result ? Number(after.result) : null;
      if (nonceAfter !== null && nonceAfter <= tx.nonce) notes.push(`nonce after inclusion ${nonceAfter} not advanced past ${tx.nonce}`);
    } else notes.push('receipt not observed on target before timeout');

    return {
      metrics: {
        ...marks, failedRequests: 0, broadcast: true, txHash: hash, nonceUsed: tx.nonce,
        receiptOnTargetMs: found.target?.ms ?? null, receiptOnReferenceMs: found.reference?.ms ?? null,
        includedBlock: found.target?.block ?? found.reference?.block ?? null, nonceAfter,
      },
      notes,
    };
  },
};
