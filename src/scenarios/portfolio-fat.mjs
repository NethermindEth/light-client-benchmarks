import { hex, erc20Call, multicall, decodeMulticall, pool, soft, topicFor, marker, TRANSFER_TOPIC } from './common.mjs';

/**
 * Portfolio tracker over "fat" accounts: the busiest EOAs and most active ERC-20 contracts
 * (config/<network>-fat-accounts.json). Exercises deep storage tries, per-token eth_call without
 * multicall, a Multicall3 sweep, Transfer-history logs, eth_getProof, and a correctness cross-check
 * of the same reads against the reference at one explicit block.
 */
export default {
  id: 'portfolio-fat',
  title: 'Portfolio over fat accounts',
  description: 'Balances, nonces and code for the four busiest EOAs; balanceOf for 8 popular tokens per account (individually with concurrency 4, then one Multicall3); Transfer history; eth_getProof; and a cross-check against the reference at a pinned block.',
  async run({ client, reference, cfg, fat }) {
    const { marks, mark } = marker();
    const failures = [];
    const track = r => { if (r.error) failures.push(r.error); return r; };

    const eoas = fat.fatEoas.slice(0, 4).map(e => e.address);
    const tokens = fat.erc20.slice(0, 8).map(t => t.address);

    await Promise.all(eoas.flatMap(a => [
      soft(client, 'eth_getBalance', [a, 'latest'], { step: 'fat-eoa-balance' }).then(track),
      soft(client, 'eth_getTransactionCount', [a, 'latest'], { step: 'fat-eoa-nonce' }).then(track),
      soft(client, 'eth_getCode', [a, 'latest'], { step: 'fat-eoa-code' }).then(track),
    ]));
    mark('accountsMs');

    const pairs = eoas.flatMap(a => tokens.map(t => ({ to: t, data: erc20Call('balanceOf', [a]) })));
    await pool(pairs, 4, c => soft(client, 'eth_call', [c, 'latest'], { step: 'balanceOf-individual' }).then(track));
    mark('individualBalancesMs');

    track(await soft(client, 'eth_call', [{ to: cfg.multicall3, data: multicall(pairs) }, 'latest'], { step: 'balanceOf-multicall3' }));
    mark('multicallMs');

    const head = Number((await soft(client, 'eth_blockNumber', [])).result ?? 0);
    if (head) {
      track(await soft(client, 'eth_getLogs',
        [{ fromBlock: hex(head - 511), toBlock: hex(head), topics: [TRANSFER_TOPIC, null, topicFor(eoas[1])] }],
        { step: 'incoming-transfers-512' }));
      track(await soft(client, 'eth_getLogs',
        [{ address: tokens[0], fromBlock: hex(head - 127), toBlock: hex(head), topics: [TRANSFER_TOPIC] }],
        { step: 'token-transfers-128' }));
    }
    mark('historyMs');

    track(await soft(client, 'eth_getProof', [tokens[0], ['0x0', '0x1', '0x2'], 'latest'], { step: 'eth_getProof-token' }));
    track(await soft(client, 'eth_getProof', [cfg.wallet.sender, [], 'latest'], { step: 'eth_getProof-wallet' }));
    mark('proofsMs');

    // Correctness: the same reads at one explicit block on target and reference must agree.
    let mismatches = 0, compared = 0;
    const notes = [];
    if (head && reference) {
      const pinned = hex(head - 2);
      const reads = [
        ...eoas.map(a => ['eth_getBalance', [a, pinned]]),
        ...eoas.map(a => ['eth_getTransactionCount', [a, pinned]]),
        ['eth_call', [{ to: cfg.multicall3, data: multicall(pairs) }, pinned]],
      ];
      for (const [method, params] of reads) {
        const [a, b] = await Promise.all([
          soft(client, method, params, { step: 'cross-check' }),
          soft(reference, method, params, { step: 'cross-check' }),
        ]);
        if (a.error || b.error) continue;
        compared++;
        const same = method === 'eth_call'
          ? JSON.stringify(decodeMulticall(a.result), big) === JSON.stringify(decodeMulticall(b.result), big)
          : BigInt(a.result) === BigInt(b.result);
        if (!same) { mismatches++; notes.push(`mismatch ${method} ${JSON.stringify(params).slice(0, 80)}`); }
      }
    }
    mark('crossCheckMs');

    notes.push(...new Set(failures.map(e => `${e.code}: ${e.message}`)));
    return { metrics: { ...marks, failedRequests: failures.length, crossChecked: compared, crossCheckMismatches: mismatches }, notes: notes.slice(0, 6) };
  },
};

const big = (_, v) => (typeof v === 'bigint' ? v.toString() : v);
