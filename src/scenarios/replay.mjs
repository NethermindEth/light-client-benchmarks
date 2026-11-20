import { readFileSync } from 'node:fs';
import { sleep, marker } from './common.mjs';

/**
 * Replays a real wallet capture (recordings/<wallet>/<capture>/rpc.jsonl, made with
 * tools/record-proxy.mjs) against the target: the same requests, batches and relative timing.
 * Block numbers the wallet pinned are remapped to the live head the target reported for the
 * corresponding recorded eth_blockNumber. eth_sendRawTransaction is not replayed (the signed
 * transaction is spent); lookups of its hash are replayed and simply return null.
 * Options: replayCapture (path), replaySpeed (default 1 = real time), replayMaxGapMs.
 */
export default {
  id: 'replay',
  title: 'Recorded wallet session replay',
  description: 'Replays a captured real wallet session (requests, batches and timing) with pinned block numbers remapped to the live head.',
  async run({ client, options, lane }) {
    const capture = options.replayCaptures?.[lane] ?? options.replayCapture;
    if (!capture) throw new Error('replay needs --replay <capture dir> (or lane-specific replay:<name>=<dir>)');
    const entries = readFileSync(`${capture}/rpc.jsonl`, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(e => e.type === 'rpc');
    const speed = options.replaySpeed ?? 1;
    const maxGap = options.replayMaxGapMs ?? Infinity;
    const { marks, mark } = marker();
    const blockMap = new Map();
    // Anchor: the newest head the recording saw, against the target's live head now. Wallets pin
    // numbers from their cached block tracker, not only right after an eth_blockNumber.
    const recordedHead = Math.max(0, ...entries.flatMap(e => {
      const items = Array.isArray(e.request) ? e.request : [e.request];
      const resp = Array.isArray(e.response) ? e.response : [e.response];
      return items.filter(it => it.method === 'eth_blockNumber').map(it => Number(resp.find(r => r?.id === it.id)?.result ?? 0));
    }));
    const anchor = await client.call('eth_blockNumber', [], { step: 'replay-anchor', allowError: true });
    const liveHead = anchor.result ? Number(anchor.result) : null;
    const shift = v => {
      if (blockMap.has(v)) return blockMap.get(v);
      if (liveHead && recordedHead && /^0x[0-9a-f]{1,8}$/.test(v) && Math.abs(Number(v) - recordedHead) < 5000) return '0x' + (liveHead - (recordedHead - Number(v))).toString(16);
      return v;
    };
    const remap = v => (typeof v === 'string' ? shift(v) : Array.isArray(v) ? v.map(remap) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'value' || k === 'data' || k === 'input' || k === 'gas' ? x : remap(x)])) : v);
    const failures = [];
    let expectedFailures = 0;
    const recordedError = (resp, id) => Boolean((Array.isArray(resp) ? resp : [resp]).find(r => r?.id === id)?.error);
    let skipped = 0, sent = 0;
    const t0 = performance.now();
    let virtual = 0;
    const inflight = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (i > 0) virtual += Math.min(maxGap, e.startMs - entries[i - 1].startMs) / speed;
      const wait = virtual - (performance.now() - t0);
      if (wait > 0) await sleep(wait);
      const items = Array.isArray(e.request) ? e.request : [e.request];
      const recorded = Array.isArray(e.response) ? e.response : [e.response];
      const live = items.filter(it => it.method !== 'eth_sendRawTransaction' && it.method !== 'eth_sendTransaction');
      skipped += items.length - live.length;
      if (!live.length) continue;
      sent += live.length;
      const job = (async () => {
        if (e.batch) {
          const out = await client.batch(live.map(it => [it.method, remap(it.params ?? [])]), { step: 'replay-batch' });
          out.forEach((o, k) => { if (o.error) (recordedError(e.response, live[k].id) ? expectedFailures++ : failures.push(o.error)); });
          return;
        }
        const it = live[0];
        const r = await client.call(it.method, remap(it.params ?? []), { step: `replay ${it.method}`, allowError: true });
        if (r.error) (recordedError(e.response, it.id) ? expectedFailures++ : failures.push(r.error));
        // Map the recorded head to the live one so later pinned selectors stay valid.
        const rec = recorded.find(x => x?.id === it.id)?.result;
        if (it.method === 'eth_blockNumber' && typeof rec === 'string' && r.result) blockMap.set(rec, r.result);
      })();
      // Preserve wallet concurrency: requests that overlapped in the capture overlap here too.
      inflight.push(job);
      const next = entries[i + 1];
      if (!next || next.startMs >= e.endMs) await Promise.all(inflight.splice(0));
    }
    await Promise.all(inflight);
    mark('replayedMs');
    return {
      metrics: { ...marks, requests: sent, skippedSends: skipped, failedRequests: failures.length, failedAsRecorded: expectedFailures, recordedSpanMs: entries.length ? entries.at(-1).startMs - entries[0].startMs : 0 },
      notes: [...new Set(failures.map(f => `${f.code}: ${f.message}`))].slice(0, 5),
    };
  },
};
