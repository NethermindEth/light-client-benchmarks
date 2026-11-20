import { hex, soft } from './common.mjs';

/**
 * Activity tab and explorer-style lookups: the transaction sent earlier in the run (or a recent
 * transaction from an older block), receipts, a full block with transactions, block receipts, and
 * balances at explicit recent blocks and at finalized.
 */
export default {
  id: 'history-lookups',
  title: 'Activity and history lookups',
  description: 'Transaction and receipt by hash (the run\'s own send, otherwise one from an older block), a 64-blocks-old block with full transactions, block receipts, transaction count by number and balances at explicit blocks and at finalized.',
  async run({ client, cfg, state }) {
    const t0 = performance.now();
    const failures = [];
    const track = r => { if (r.error) failures.push(r.error); return r; };

    const head = Number(track(await soft(client, 'eth_blockNumber', [])).result ?? 0);
    if (!head) return { metrics: { failedRequests: failures.length } };
    const old = hex(head - 64);
    const block = track(await soft(client, 'eth_getBlockByNumber', [old, true], { step: 'block-with-txs' }));
    const hash = state.sentTx?.hash ?? block.result?.transactions?.[0]?.hash;

    if (hash) {
      await Promise.all([
        soft(client, 'eth_getTransactionByHash', [hash], { step: state.sentTx ? 'own-tx-by-hash' : 'tx-by-hash' }).then(track),
        soft(client, 'eth_getTransactionReceipt', [hash], { step: state.sentTx ? 'own-receipt' : 'receipt' }).then(track),
      ]);
    }
    await Promise.all([
      soft(client, 'eth_getBlockReceipts', [old], { step: 'block-receipts' }).then(track),
      soft(client, 'eth_getBlockTransactionCountByNumber', [hex(head - 10)]).then(track),
      soft(client, 'eth_getBalance', [cfg.wallet.sender, hex(head - 8)], { step: 'historical-balance-8' }).then(track),
      soft(client, 'eth_getBalance', [cfg.wallet.sender, hex(head - 30)], { step: 'historical-balance-30' }).then(track),
      soft(client, 'eth_getBalance', [cfg.wallet.sender, 'finalized'], { step: 'finalized-balance' }).then(track),
    ]);
    return {
      metrics: { totalMs: Math.round(performance.now() - t0), failedRequests: failures.length, ownTx: Boolean(state.sentTx) },
      notes: [...new Set(failures.map(e => `${e.code}: ${e.message}`))].slice(0, 4),
    };
  },
};
