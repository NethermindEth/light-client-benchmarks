// Reduces the timeline to per-target statistics: milestones, scenario results, latency per method
// and per step, a catalogue of distinct errors, and resource usage.

import { percentile } from './scenarios/common.mjs';

function stats(durations) {
  return {
    count: durations.length,
    p50: percentile(durations, 0.5),
    p90: percentile(durations, 0.9),
    p99: percentile(durations, 0.99),
    max: durations.length ? Math.round(Math.max(...durations)) : null,
  };
}

function groupLatency(events, key) {
  const groups = new Map();
  for (const e of events) {
    const k = key(e);
    if (!groups.has(k)) groups.set(k, { ok: [], failed: 0 });
    const g = groups.get(k);
    if (e.ok) g.ok.push(e.durationMs); else g.failed++;
  }
  return Object.fromEntries([...groups.entries()].sort().map(([k, g]) => [k, { ...stats(g.ok), failed: g.failed }]));
}

export function summarize(meta, events, arms) {
  const out = { runId: meta.runId, network: meta.network, arms: {} };
  for (const { id, results } of arms) {
    const target = meta.targets.find(t => t.id === id);
    const rpc = events.filter(e => e.type === 'rpc' && e.arm === id && e.role === 'target');
    const measured = rpc.filter(e => e.scenario !== 'lifecycle');
    const samples = events.filter(e => e.type === 'sample' && e.arm === id);
    const errors = new Map();
    for (const e of rpc.filter(e => !e.ok)) {
      const k = `${e.method} | ${e.errorCode} | ${e.error}`;
      errors.set(k, (errors.get(k) ?? 0) + 1);
    }
    const last = samples.at(-1) ?? {};
    const cpu = samples.map(s => s.cpuPercent).filter(Number.isFinite);
    const mem = samples.map(s => s.memBytes).filter(Number.isFinite);
    const lag = samples.filter(s => Number.isFinite(s.latestBlock) && Number.isFinite(s.referenceBlock)).map(s => s.referenceBlock - s.latestBlock);
    out.arms[id] = {
      label: target?.label ?? id,
      milestones: Object.fromEntries(Object.entries(target?.milestones ?? {}).map(([k, v]) => [k, v.sinceStartMs])),
      failed: target?.failed ?? null,
      scenarios: Object.fromEntries(results.map(r => [r.scenario, { durationMs: r.durationMs, metrics: r.metrics, notes: r.notes ?? [], error: r.error ?? null }])),
      requests: { total: measured.length, failed: measured.filter(e => !e.ok).length, startupProbes: rpc.length - measured.length },
      latencyByMethod: groupLatency(measured, e => e.method),
      latencyByStep: groupLatency(measured, e => `${e.scenario} / ${e.step}`),
      errors: [...errors.entries()].sort((a, b) => b[1] - a[1]).map(([k, count]) => {
        const [method, code, message] = k.split(' | ');
        return { method, code, message, count };
      }),
      resources: {
        cpuAvgPercent: cpu.length ? Math.round(cpu.reduce((a, b) => a + b, 0) / cpu.length * 10) / 10 : null,
        cpuMaxPercent: cpu.length ? Math.max(...cpu) : null,
        memMaxMiB: mem.length ? Math.round(Math.max(...mem) / 2 ** 20) : null,
        netRxMiB: Number.isFinite(last.netRxBytes) ? Math.round(last.netRxBytes / 2 ** 20) : null,
        netTxMiB: Number.isFinite(last.netTxBytes) ? Math.round(last.netTxBytes / 2 ** 20) : null,
        peersLast: last.peers ?? null,
        headLagMedianBlocks: percentile(lag, 0.5),
        headLagMaxBlocks: lag.length ? Math.max(...lag) : null,
      },
    };
  }
  return out;
}
