import { erc20Call, soft } from './common.mjs';

/**
 * DeFi dapp page load: a JSON-RPC batch of token metadata (viem/ethers batch transport) plus a burst
 * of 48 concurrent eth_call reads (balances, allowances, supplies) without multicall. Surfaces
 * admission limits and tail latency under concurrency.
 */
export default {
  id: 'dapp-burst',
  title: 'Dapp page load burst',
  description: 'One JSON-RPC batch of 16 token metadata calls, then 48 concurrent eth_call reads (balanceOf, allowance, totalSupply) across 8 tokens plus block and chain checks, all in flight at once.',
  async run({ client, cfg, fat }) {
    const t0 = performance.now();
    const tokens = fat.erc20.slice(0, 8).map(t => t.address);
    const user = cfg.wallet.sender;
    const spender = cfg.kohaku.railgunRelayAdapt;

    const batch = await client.batch(tokens.flatMap(t => [
      ['eth_call', [{ to: t, data: erc20Call('symbol') }, 'latest']],
      ['eth_call', [{ to: t, data: erc20Call('decimals') }, 'latest']],
    ]), { step: 'token-metadata-batch' });
    const batchMs = Math.round(performance.now() - t0);
    const batchFailures = batch.filter(i => i.error);

    const t1 = performance.now();
    const calls = tokens.flatMap(t => [
      { to: t, data: erc20Call('balanceOf', [user]) },
      { to: t, data: erc20Call('balanceOf', [fat.fatEoas[0].address]) },
      { to: t, data: erc20Call('balanceOf', [fat.fatEoas[1].address]) },
      { to: t, data: erc20Call('allowance', [user, spender]) },
      { to: t, data: erc20Call('allowance', [fat.fatEoas[0].address, spender]) },
      { to: t, data: erc20Call('totalSupply') },
    ]);
    const results = await Promise.all([
      soft(client, 'eth_chainId', []),
      soft(client, 'eth_getBlockByNumber', ['latest', false]),
      ...calls.map(c => soft(client, 'eth_call', [c, 'latest'], { step: 'burst-eth_call' })),
    ]);
    const burstMs = Math.round(performance.now() - t1);
    const failures = [...results.filter(r => r.error).map(r => r.error), ...batchFailures.map(i => i.error)];

    return {
      metrics: { batchMs, burstMs, totalMs: Math.round(performance.now() - t0), failedRequests: failures.length, burstRequests: results.length },
      notes: [...new Set(failures.map(e => `${e.code}: ${e.message}`))].slice(0, 3),
    };
  },
};
