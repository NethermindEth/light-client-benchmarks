import { sleep, percentile, TRANSFER_TOPIC } from './common.mjs';

/**
 * Real-time consumers (activity feeds, dapps, bots): eth_subscribe newHeads and a Transfer logs
 * subscription over WebSocket on target and reference. Measures head delay after the block
 * timestamp, blocks missed relative to the reference and log notification completeness.
 */
export default {
  id: 'realtime-heads',
  title: 'WebSocket newHeads and logs',
  description: 'Subscribes to newHeads and to Transfer logs of the most active token on target and reference; measures delay from block timestamp to notification and blocks or logs missed relative to the reference.',
  passive: true,
  async run({ client, reference, fat, options }) {
    const duration = options.realtimeMs ?? 180_000;
    const token = fat.erc20[0].address;
    const heads = { target: new Map(), reference: new Map() };
    const logs = { target: new Set(), reference: new Set() };
    const closers = [];
    const notes = [];

    const open = async (rpc, who) => {
      try {
        closers.push(await rpc.subscribe(['newHeads'], (h, at) => {
          const n = Number(h.number);
          if (!heads[who].has(n)) heads[who].set(n, at + (options.clockOffsetMs ?? 0) - Number(h.timestamp) * 1000);
        }, { step: `newHeads-${who}` }));
        closers.push(await rpc.subscribe(['logs', { address: token, topics: [TRANSFER_TOPIC] }], l => {
          if (!l.removed) logs[who].add(`${Number(l.blockNumber)}:${Number(l.logIndex)}`);
        }, { step: `logs-${who}` }));
      } catch (e) {
        notes.push(`${who} subscription failed: ${e.code} ${e.message}`);
      }
    };
    await Promise.all([open(client, 'target'), reference ? open(reference, 'reference') : null]);
    await sleep(duration);
    closers.forEach(c => c());

    // Compare a settled window: the last block may still be in flight on one side.
    const firstTarget = Math.min(...heads.target.keys());
    const lastCommon = Math.min(Math.max(0, ...heads.reference.keys()), Math.max(0, ...heads.target.keys())) - 1;
    const window = [...heads.reference.keys()].filter(n => n >= firstTarget && n <= lastCommon);
    const missedHeads = window.filter(n => !heads.target.has(n)).length;
    const refLogs = [...logs.reference].filter(k => { const n = Number(k.split(':')[0]); return n >= firstTarget && n <= lastCommon; });
    const missedLogs = refLogs.filter(k => !logs.target.has(k)).length;

    const t = [...heads.target.values()], r = [...heads.reference.values()];
    return {
      metrics: {
        durationMs: duration, targetHeads: heads.target.size, referenceHeads: heads.reference.size,
        headDelayP50Ms: percentile(t, 0.5), headDelayP95Ms: percentile(t, 0.95),
        referenceHeadDelayP50Ms: percentile(r, 0.5),
        missedHeads, comparedHeads: window.length,
        targetLogs: logs.target.size, comparedLogs: refLogs.length, missedLogs,
      },
      notes,
    };
  },
};
