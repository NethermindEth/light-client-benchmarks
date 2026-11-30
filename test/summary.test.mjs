import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarize } from '../src/summary.mjs';

const arm = 'example';
const meta = { targets: [{ id: arm, milestones: { started: { atMs: 1000, sinceStartMs: 0 } } }] };

function sample(observedMs, netRxBytes, resourceBoundary, extra = {}) {
  return {
    type: 'sample', arm, startMs: observedMs - 4, observedMs, resourceSource: 'docker-engine',
    netRxBytes, netTxBytes: netRxBytes * 2, cpuTimeNs: netRxBytes * 250_000,
    memBytes: netRxBytes * 30, memAnonBytes: netRxBytes * 25, memFileBytes: netRxBytes * 4,
    observerResponseBytes: 150, resourceBoundary, ...extra,
  };
}

function rpc(startMs, endMs, extra = {}) {
  return { type: 'rpc', arm, startMs, endMs, durationMs: endMs - startMs, role: 'target',
    scenario: 'lifecycle', step: 'balance', method: 'eth_getBalance', ok: true, requestBytes: 11, bytes: 22,
    transport: 'http', ...extra };
}

test('phase offsets and deltas use the resource observation clock; quiet has no observer or RPC bytes', () => {
  const events = [
    sample(1050, 3),
    rpc(1100, 1200),
    sample(1202, 20, 'startup-end'),
    sample(1250, 27, 'quiet-start'),
    // Periodic telemetry finishes after boundary polling, so insertion order is not observation order.
    sample(1451, 43, 'quiet-end'),
    sample(1350, 35, undefined, { memBytes: 2200 }),
    sample(601_050, 100),
  ];
  const { resources: { phases, tenMinuteSample } } = summarize(meta, events, [{ id: arm, results: [] }]).arms[arm];
  assert.equal(phases.startup.fromMs, 0);
  assert.equal(phases.startup.toMs, 202);
  assert.equal(phases.startup.netRxBytes, 20);
  assert.equal(phases.startup.rpcRequestBytes, 11);
  assert.equal(phases.startup.rpcResponseBytes, 22);
  assert.equal(phases.startup.observerResponseBytes, 150);
  assert.equal(phases.quiet.fromMs, 250);
  assert.equal(phases.quiet.toMs, 451);
  assert.equal(phases.quiet.durationMs, 201);
  assert.equal(phases.quiet.netRxBytes, 16);
  assert.equal(phases.quiet.netTxBytes, 32);
  assert.equal(phases.quiet.cpuTimeNs, 4_000_000);
  assert.equal(phases.quiet.memPeakBytes, 2200);
  assert.equal(phases.quiet.memAnonEndBytes, 1075);
  assert.equal(phases.quiet.observerResponseBytes, 0);
  assert.equal(phases.quiet.rpcResponseBytes, 0);
  assert.equal(tenMinuteSample.sinceStartMs, 600_050);
});

test('counter reset or missing endpoints never appear as an exact traffic measurement', () => {
  const events = [
    sample(1250, 27, 'quiet-start'),
    sample(1350, 16),
    sample(1450, 29, 'quiet-end'),
    sample(1550, 30, 'passive-start'),
    sample(1750, 35, 'passive-end', { resourceSource: 'docker-cli' }),
  ];
  const { resources: { phases, tenMinuteSample } } = summarize(meta, events, [{ id: arm, results: [] }]).arms[arm];
  assert.equal(phases.quiet.netRxBytes, null);
  assert.equal(phases.passive, undefined);
  assert.equal(tenMinuteSample, null);
});

test('batch item and transport failure denominators remain separate from startup probes', () => {
  const events = [
    rpc(1001, 1002),
    rpc(1010, 1011, { scenario: 'work', method: 'batch[4]', items: 4, failedItems: 1, ok: false }),
    rpc(1020, 1021, { scenario: 'work', ok: false }),
    rpc(1030, 1031, { scenario: 'work' }),
  ];
  const { requests } = summarize(meta, events, [{ id: arm, results: [] }]).arms[arm];
  assert.deepEqual(requests, { total: 3, failed: 2, items: 6, failedItems: 2, startupProbes: 1 });
});
