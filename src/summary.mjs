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

const observed = sample => sample.observedMs ?? sample.startMs;
const valuesOf = (samples, field) => samples.map(s => s[field]).filter(Number.isFinite);
const maximum = values => values.length ? Math.max(...values) : null;
const sum = values => values.length ? values.reduce((total, value) => total + value, 0) : null;

function phaseResources(samples, requests, startedMs, name) {
  const end = samples.find(s => s.resourceBoundary === name + '-end');
  const startup = name === 'startup';
  const start = startup ? null : samples.find(s => s.resourceBoundary === name + '-start');
  if (end?.resourceSource !== 'docker-engine' || (!startup && start?.resourceSource !== end.resourceSource)) return null;

  const startMs = startup ? startedMs : start.observedMs;
  const endMs = end.observedMs;
  if (!Number.isFinite(startMs) || !(endMs > startMs)) return null;
  const inside = samples.filter(s => s.resourceSource === end.resourceSource && s.observedMs >= startMs && s.observedMs <= endMs);
  const traffic = requests.filter(r => r.startMs >= startMs && r.endMs <= endMs && r.transport?.startsWith('http'));
  const durationMs = endMs - startMs;
  function delta(field) {
    const initial = startup ? 0 : start[field];
    const values = [initial, ...valuesOf(inside, field), end[field]];
    return values.every((value, i) => Number.isFinite(value) && (i === 0 || value >= values[i - 1])) ? end[field] - initial : null;
  }

  const cpuTimeNs = delta('cpuTimeNs');
  return {
    fromMs: Math.round(startMs - startedMs), toMs: Math.round(endMs - startedMs), durationMs: Math.round(durationMs),
    cpuTimeNs, cpuMeanPercent: cpuTimeNs === null ? null : cpuTimeNs / (durationMs * 10_000),
    netRxBytes: delta('netRxBytes'), netTxBytes: delta('netTxBytes'),
    memPeakBytes: maximum(valuesOf(inside, 'memBytes')),
    memEndBytes: end.memBytes ?? null, memCgroupEndBytes: end.memCgroupBytes ?? null,
    memAnonEndBytes: end.memAnonBytes ?? null, memFileEndBytes: end.memFileBytes ?? null,
    observerResponseBytes: delta('observerResponseBytes'),
    observerStatusBytes: delta('observerStatusBytes'), observerMetricsBytes: delta('observerMetricsBytes'), observerHeadBytes: delta('observerHeadBytes'),
    rpcRequestBytes: sum(valuesOf(traffic, 'requestBytes')) ?? 0, rpcResponseBytes: sum(valuesOf(traffic, 'bytes')) ?? 0,
    samples: inside.length,
  };
}

export function summarize(meta, events, arms) {
  const out = { runId: meta.runId, network: meta.network, arms: {} };
  for (const { id, results } of arms) {
    const target = meta.targets.find(t => t.id === id);
    const rpc = events.filter(e => e.type === 'rpc' && e.arm === id && e.role === 'target');
    const measured = rpc.filter(e => e.scenario !== 'lifecycle');
    const samples = events.filter(e => e.type === 'sample' && e.arm === id).sort((a, b) => observed(a) - observed(b));
    const errors = new Map();
    for (const e of rpc.filter(e => !e.ok)) {
      const k = `${e.method} | ${e.errorCode} | ${e.error}`;
      errors.set(k, (errors.get(k) ?? 0) + 1);
    }
    const last = samples.findLast(s => Number.isFinite(s.netRxBytes) || Number.isFinite(s.netTxBytes)) ?? {};
    const cpu = valuesOf(samples, 'cpuPercent');
    const mem = valuesOf(samples, 'memBytes');
    const startedMs = target?.milestones?.started?.atMs;
    const phases = Object.fromEntries(['startup', 'active', 'quiet', 'passive'].map(name => [name, phaseResources(samples, rpc, startedMs, name)]).filter(([, data]) => data));
    const tenMinutes = samples.find(s => Number.isFinite(s.memBytes) && observed(s) - startedMs >= 600_000);
    const items = measured.reduce((total, e) => total + (e.items ?? 1), 0);
    const failedItems = measured.reduce((total, e) => total + (e.failedItems ?? (e.ok ? 0 : e.items ?? 1)), 0);
    const lag = samples.filter(s => s.latestBlock > 0 && s.referenceBlock > 0).map(s => s.referenceBlock - s.latestBlock);
    out.arms[id] = {
      label: target?.label ?? id,
      milestones: Object.fromEntries(Object.entries(target?.milestones ?? {}).map(([k, v]) => [k, v.sinceStartMs])),
      failed: target?.failed ?? null,
      scenarios: Object.fromEntries(results.map(r => [r.scenario, { durationMs: r.durationMs, metrics: r.metrics, notes: r.notes ?? [], error: r.error ?? null }])),
      requests: { total: measured.length, failed: measured.filter(e => !e.ok).length, items, failedItems, startupProbes: rpc.length - measured.length },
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
        resourceSource: samples.findLast(s => s.resourceSource)?.resourceSource ?? null,
        phases,
        tenMinuteSample: tenMinutes ? {
          sinceStartMs: Math.round(observed(tenMinutes) - startedMs), memBytes: tenMinutes.memBytes,
          memCgroupBytes: tenMinutes.memCgroupBytes, memAnonBytes: tenMinutes.memAnonBytes, memFileBytes: tenMinutes.memFileBytes,
        } : null,
        observerResponseBytes: maximum(valuesOf(samples, 'observerResponseBytes')),
        observerStatusBytes: maximum(valuesOf(samples, 'observerStatusBytes')),
        observerMetricsBytes: maximum(valuesOf(samples, 'observerMetricsBytes')),
        observerHeadBytes: maximum(valuesOf(samples, 'observerHeadBytes')),
        peersLast: samples.findLast(s => s.peers)?.peers ?? null,
        headLagMedianBlocks: percentile(lag, 0.5),
        headLagMaxBlocks: lag.length ? Math.max(...lag) : null,
      },
    };
  }
  return out;
}
