import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TargetMonitor } from '../src/lifecycle.mjs';
import { now } from '../src/rpc.mjs';

test('startup milestones come from status and quiet sampling adds no HTTP observer traffic', async t => {
  const events = [];
  const requests = [];
  const fetch = globalThis.fetch;
  const routed = {
    '/status': { startupStage: 'running', rpcInitialized: true, latest: { fresh: true, blockNumber: 42, beaconSlot: 67 },
      finalized: { fresh: true, blockNumber: 40, beaconSlot: 65 }, hostedAccounts: [] },
  };
  globalThis.fetch = async url => {
    const path = new URL(url).pathname;
    requests.push(path);
    if (!Object.hasOwn(routed, path)) throw new Error('unexpected observer request');
    return new Response(JSON.stringify(routed[path]), { status: 200 });
  };
  t.after(() => { globalThis.fetch = fetch; });
  const statusObserved = Promise.withResolvers();
  const quietSampled = Promise.withResolvers();
  let quiet = false;
  const monitor = new TargetMonitor({
    arm: 'test', handle: { url: 'http://127.0.0.1', statusUrl: 'http://127.0.0.1/status',
      metricsUrl: 'http://127.0.0.1/metrics', container: { id: 'test-container' }, startedMs: now() },
    timeline: {
      write(event) {
        events.push(event);
        if (event.name === 'latest_head_fresh') statusObserved.resolve();
        if (quiet && event.type === 'sample' && !event.resourceBoundary) quietSampled.resolve();
      },
    },
    readResources: async () => ({ requestedMs: now(), observedMs: now(), resourceSource: 'docker-engine', netRxBytes: 47 }),
    statusIntervalMs: 1, sampleIntervalMs: 1,
  });

  monitor.start();
  try {
    await statusObserved.promise;
    assert.equal(monitor.milestones.checkpoint_accepted.detail.observedStage, 'running');
    assert.deepEqual(monitor.milestones.finalized_head_known.detail, { block: 40, slot: 65 });
    assert.deepEqual(monitor.milestones.latest_head_fresh.detail, { block: 42, slot: 67 });
    await monitor.pauseObservers();
    const beforeQuiet = [...requests];
    quiet = true;
    await monitor.resourceBoundary('quiet-start');
    await quietSampled.promise;
    await monitor.resourceBoundary('quiet-end');
    assert.deepEqual(requests, beforeQuiet);
    const bounds = events.filter(e => e.resourceBoundary?.startsWith('quiet-'));
    assert.equal(bounds.length, 2);
    assert.equal(bounds[0].observerStatusBytes, Buffer.byteLength(JSON.stringify(routed['/status'])));
    assert.equal(bounds[0].observerStatusBytes, bounds[1].observerStatusBytes);
    assert.equal(bounds[1].observerMetricsBytes, 0);
    assert.equal(bounds[1].netRxBytes, 47);
  } finally {
    await monitor.stop();
  }
});
