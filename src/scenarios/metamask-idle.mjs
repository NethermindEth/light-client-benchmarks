import { erc20Call, multicall, soft, sleep, percentile } from './common.mjs';

/**
 * Wallet left open: block-tracker polling of eth_blockNumber once per slot; on every new block the
 * wallet refreshes the latest block, account balances and token balances. Measures availability,
 * per-tick latency, freshness errors and head lag against the reference sampled at the same moment.
 */
export default {
  id: 'metamask-idle',
  title: 'Wallet left open (liveness)',
  description: 'Polls eth_blockNumber every 12 s; on each new block refreshes the latest block, two account balances and a Multicall3 token sweep, while sampling the reference head to measure lag.',
  passive: true,
  async run({ client, reference, cfg, fat, options }) {
    const duration = options.idleMs ?? 300_000;
    const pollMs = options.idlePollMs ?? 12_000;
    const accounts = [cfg.wallet.sender, cfg.wallet.recipient];
    const tokens = [...cfg.walletTokens, ...fat.erc20.slice(0, 5).map(t => t.address)];
    const sweep = multicall(accounts.flatMap(a => tokens.map(t => ({ to: t, data: erc20Call('balanceOf', [a]) }))));

    const lags = [], tickMs = [];
    let ticks = 0, okTicks = 0, staleErrors = 0, refreshes = 0, lastHead = null;
    const startedAt = performance.now();
    while (performance.now() - startedAt < duration) {
      const tickStart = performance.now();
      ticks++;
      const [bn, ref] = await Promise.all([
        soft(client, 'eth_blockNumber', [], { step: 'block-tracker' }),
        reference ? soft(reference, 'eth_blockNumber', [], { step: 'reference-head', timeoutMs: 5000 }) : {},
      ]);
      let ok = !bn.error;
      if (bn.result && ref.result) lags.push(Number(ref.result) - Number(bn.result));
      if (bn.result && bn.result !== lastHead) {
        lastHead = bn.result;
        refreshes++;
        const r = await Promise.all([
          soft(client, 'eth_getBlockByNumber', ['latest', false], { step: 'refresh-block' }),
          ...accounts.map(a => soft(client, 'eth_getBalance', [a, 'latest'], { step: 'refresh-balance' })),
          soft(client, 'eth_call', [{ to: cfg.multicall3, data: sweep }, 'latest'], { step: 'refresh-tokens' }),
        ]);
        for (const x of r) if (x.error) { ok = false; if (x.error.code === -32001) staleErrors++; }
      }
      if (ok) okTicks++;
      tickMs.push(performance.now() - tickStart);
      await sleep(Math.max(0, pollMs - (performance.now() - tickStart)));
    }

    return {
      metrics: {
        durationMs: Math.round(performance.now() - startedAt), ticks, availability: ticks ? okTicks / ticks : null,
        refreshes, staleErrors,
        headLagMedian: percentile(lags, 0.5), headLagMax: lags.length ? Math.max(...lags) : null,
        tickP50Ms: percentile(tickMs, 0.5), tickP95Ms: percentile(tickMs, 0.95),
      },
    };
  },
};
