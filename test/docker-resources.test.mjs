import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dockerResourceCounters, dockerSocketPath } from '../src/docker-resources.mjs';

test('the sampler honors local Docker socket and named pipe endpoints', () => {
  assert.equal(dockerSocketPath('unix:///run/user/1000/docker.sock'), '/run/user/1000/docker.sock');
  assert.equal(dockerSocketPath('npipe:////./pipe/dockerDesktopLinuxEngine'), '\\\\.\\pipe\\dockerDesktopLinuxEngine');
  assert.equal(dockerSocketPath('ssh://docker-host'), undefined);
  assert.equal(dockerSocketPath('tcp://127.0.0.1:2375'), undefined);
});

for (const [kind, stats] of [
  ['v1', { total_rss: 630, total_cache: 340, total_inactive_file: 280 }],
  ['v2', { anon: 630, file: 340, inactive_file: 280 }],
]) test('decodes raw ' + kind + ' cgroup and interface counters', () => {
  assert.deepEqual(dockerResourceCounters({
    cpu_stats: { cpu_usage: { total_usage: 92_145_875 } },
    memory_stats: { usage: 1000, stats },
    networks: { eth0: { rx_bytes: 1234, tx_bytes: 5678 }, eth1: { rx_bytes: 901, tx_bytes: 0 } },
    pids_stats: { current: 12 },
  }), {
    resourceSource: 'docker-engine', memBytes: 720, memCgroupBytes: 1000, memAnonBytes: 630,
    memFileBytes: 340, memInactiveFileBytes: 280, cpuTimeNs: 92_145_875, netRxBytes: 2135,
    netTxBytes: 5678, kernelTasks: 12,
  });
});

test('preserves zeroes and does not turn unavailable counters into measured zeroes', () => {
  const empty = dockerResourceCounters({ memory_stats: {}, networks: {} });
  assert.equal(empty.memBytes, undefined);
  assert.equal(empty.netRxBytes, undefined);
  assert.equal(empty.netTxBytes, undefined);

  const partial = dockerResourceCounters({
    memory_stats: { usage: 1000, stats: { anon: 0 } },
    networks: { eth0: { rx_bytes: 0, tx_bytes: 0 }, eth1: { tx_bytes: 0 } },
  });
  assert.equal(partial.memBytes, undefined);
  assert.equal(partial.memAnonBytes, 0);
  assert.equal(partial.netRxBytes, undefined);
  assert.equal(partial.netTxBytes, 0);
});
