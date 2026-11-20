import { hex, soft, marker } from './common.mjs';

/**
 * Kohaku wallet balances and a Railgun shield preparation, replaying the request pattern recorded
 * from kohaku-cli: a sequential 450-block eth_getLogs scan of the Railgun proxy, a Privacy Pools
 * history query, registry/ENS/token reads, then shield simulation and gas estimation.
 */
export default {
  id: 'kohaku-railgun',
  title: 'Kohaku: Railgun scan and shield preparation',
  description: 'Sequential eth_getLogs scan of the Railgun proxy over the last 3,600 blocks in 450-block windows, an older Privacy Pools log range (~20k blocks back), the recorded registry, ENS and token calls, then shield eth_call and eth_estimateGas from the Kohaku account.',
  async run({ client, cfg }) {
    const k = cfg.kohaku;
    const { marks, mark } = marker();
    const failures = [];
    const track = r => { if (r.error) failures.push(r.error); return r; };

    track(await soft(client, 'eth_chainId', []));
    const head = Number(track(await soft(client, 'eth_blockNumber', [])).result ?? 0);
    if (!head) return { metrics: { failedRequests: failures.length }, notes: ['eth_blockNumber failed'] };

    let logs = 0;
    for (let from = head - k.logScanBlocks + 1; from <= head; from += k.logScanChunk) {
      const r = track(await soft(client, 'eth_getLogs',
        [{ address: k.railgunProxy, fromBlock: hex(from), toBlock: hex(Math.min(head, from + k.logScanChunk - 1)) }],
        { step: 'railgun-log-scan' }));
      logs += r.result?.length ?? 0;
    }
    mark('railgunScanMs');

    const pp = k.privacyPools;
    const ppFrom = head - pp.blocksBack;
    track(await soft(client, 'eth_getLogs',
      [{ address: pp.address, topics: pp.topics, fromBlock: hex(ppFrom), toBlock: hex(ppFrom + pp.span) }],
      { step: 'privacy-pools-history' }));
    mark('historyQueryMs');

    for (const c of k.balanceCalls)
      track(await soft(client, 'eth_call', [c.call, 'latest'], { step: c.label }));
    track(await soft(client, 'eth_getBalance', [cfg.wallet.sender, 'latest'], { step: 'eth-balance' }));
    mark('balancesMs');

    track(await soft(client, 'eth_call', [k.shield, 'latest'], { step: 'shield-simulate' }));
    await Promise.all([
      soft(client, 'eth_getBlockByNumber', ['latest', false], { step: 'fee-base' }).then(track),
      soft(client, 'eth_maxPriorityFeePerGas', [], { step: 'fee-tip' }).then(track),
    ]);
    const gas = track(await soft(client, 'eth_estimateGas', [k.shield], { step: 'shield-estimate' }));
    mark('shieldReadyMs');

    return {
      metrics: { ...marks, failedRequests: failures.length, railgunLogs: logs, shieldGas: gas.result ? Number(gas.result) : null },
      notes: [...new Set(failures.map(e => `${e.code}: ${e.message}`))].slice(0, 4),
    };
  },
};
