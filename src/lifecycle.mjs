// Starts benchmark targets, watches their startup and samples container resources throughout the run.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync } from 'node:fs';
import { now } from './rpc.mjs';

const run = promisify(execFile);
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function docker(...args) {
  const { stdout } = await run('docker', args, { maxBuffer: 256 * 1024 * 1024 });
  return stdout.trim();
}

/** Expands `${name}` placeholders in target arguments; arrays become comma-separated lists. */
export function expandArgs(args, vars) {
  return args.map(a => a.replace(/\$\{(\w+)\}/g, (_, k) => {
    const v = vars[k];
    if (v === undefined) throw new Error(`Unknown target argument variable ${k}`);
    return Array.isArray(v) ? v.join(',') : String(v);
  }));
}

export async function startTarget(target, index, runId, vars) {
  if (target.kind === 'remote') return { url: target.url, wsUrl: target.wsUrl, startedMs: now() };
  if (target.kind !== 'docker') throw new Error('Unsupported target kind ' + target.kind);

  const rpcPort = 28545 + index * 10;
  const p2pBase = 39000 + index * 10;
  const name = ('lcb-' + runId + '-' + target.id).toLowerCase().replace(/[^a-z0-9_.-]/g, '-');
  const ports = target.ports ?? { rpc: 8545, tcp: [30303, 9050], udp: [30303, 9050, 9051] };
  const portArgs = ['-p', '127.0.0.1:' + rpcPort + ':' + ports.rpc];
  ports.tcp.forEach((p, i) => portArgs.push('-p', (p2pBase + i) + ':' + p + '/tcp'));
  ports.udp.forEach((p, i) => portArgs.push('-p', (p2pBase + i) + ':' + p + '/udp'));
  const envArgs = Object.entries(target.env ?? {}).flatMap(([k, v]) => ['-e', k + '=' + v]);
  const args = expandArgs(target.args ?? [], vars);
  // Resolve the local image before timing startup, and run the resolved content ID.
  const imageId = await docker('image', 'inspect', '--format', '{{.Id}}', target.image);
  const startedMs = now();
  const id = await docker('run', '-d', '--pull=never', '--name', name, ...portArgs, ...envArgs, ...(target.dockerArgs ?? []), imageId, ...args);
  const base = 'http://127.0.0.1:' + rpcPort;
  return {
    url: base,
    wsUrl: target.wsPath ? 'ws://127.0.0.1:' + rpcPort + target.wsPath : undefined,
    statusUrl: target.statusPath ? base + target.statusPath : undefined,
    metricsUrl: target.metricsPath ? base + target.metricsPath : undefined,
    container: { id, name, imageId, args },
    startedMs,
  };
}

export async function stopTarget(handle, dir) {
  if (!handle.container) return;
  const { name } = handle.container;
  try {
    const logs = await run('docker', ['logs', '-t', name], { maxBuffer: 512 * 1024 * 1024 });
    writeFileSync(`${dir}/container.log`, logs.stdout + logs.stderr);
    writeFileSync(`${dir}/container-inspect.json`, await docker('inspect', name));
  } catch (e) {
    writeFileSync(`${dir}/container.log`, `failed to collect logs: ${e.message}\n`);
  }
  await docker('rm', '-f', '-v', name).catch(() => { });
}

const metric = (lines, name, labels) => {
  const line = lines.find(l => (l.startsWith(name + '{') || l.startsWith(name + ' ')) &&
    Object.entries(labels).every(([key, value]) => l.includes(key + '="' + value + '"')));
  return line ? Number(line.slice(line.lastIndexOf(' ') + 1)) : undefined;
};

const parseBytes = s => {
  const m = /^([\d.]+)\s*([kKMGT]?i?B)$/.exec(s.trim());
  if (!m) return undefined;
  const unit = { B: 1, kB: 1e3, KB: 1e3, KiB: 1024, MB: 1e6, MiB: 1024 ** 2, GB: 1e9, GiB: 1024 ** 3, TB: 1e12, TiB: 1024 ** 4 }[m[2]];
  return Math.round(Number(m[1]) * unit);
};

async function readCliStats(name) {
  const { stdout } = await run('docker', ['stats', '--no-stream', '--format', '{{json .}}', name], { timeout: 4000 });
  const stats = JSON.parse(stdout);
  const [netRxBytes, netTxBytes] = stats.NetIO.split('/').map(parseBytes);
  return {
    resourceSource: 'docker-cli',
    observedMs: now(),
    cpuPercent: Number.parseFloat(stats.CPUPerc),
    memBytes: parseBytes(stats.MemUsage.split('/')[0]),
    netRxBytes,
    netTxBytes,
  };
}

/** Monitors one target without making HTTP observer requests during the optional quiet window. */
export class TargetMonitor {
  constructor({ arm, handle, timeline, reference, readResources, peerMetrics = false, waitForHosted = false, statusIntervalMs = 500, sampleIntervalMs = 5000 }) {
    Object.assign(this, { arm, handle, timeline, reference, readResources, peerMetrics, waitForHosted, statusIntervalMs, sampleIntervalMs });
    this.milestones = {};
    this.last = {};
    this.observerBytes = { status: 0, metrics: 0, head: 0 };
    this.stopped = false;
    this.quiet = false;
  }

  milestone(name, detail, atMs = now()) {
    if (this.milestones[name]) return;
    const sinceStartMs = Math.round(atMs - this.handle.startedMs);
    this.milestones[name] = { atMs, sinceStartMs, detail };
    this.timeline.write({ type: 'milestone', arm: this.arm, name, startMs: atMs, endMs: atMs, sinceStartMs, detail });
  }

  start() {
    this.milestone('started', undefined, this.handle.startedMs);
    if (this.handle.container) this.milestone('container_created');
    this.loops = [this.#statusLoop(), this.#sampleLoop()];
  }

  async stop() {
    this.stopped = true;
    await Promise.allSettled(this.loops);
  }

  async pauseObservers() {
    this.quiet = true;
    await Promise.allSettled([this.statusPoll, this.telemetryPoll]);
  }

  resumeObservers() {
    this.quiet = false;
  }

  async resourceBoundary(name) {
    if (!this.handle.container || !this.readResources) return;
    try {
      const counters = await this.readResources(this.handle.container.id);
      this.timeline.write({
        type: 'sample', arm: this.arm, startMs: counters.observedMs, resourceBoundary: name,
        ...counters, ...this.#observerCounters(),
      });
    } catch (error) {
      this.timeline.write({ type: 'sample', arm: this.arm, startMs: now(), resourceBoundary: name, resourceError: error.message });
    }
  }

  #observerCounters() {
    const { status, metrics, head } = this.observerBytes;
    return { observerResponseBytes: status + metrics + head, observerStatusBytes: status,
      observerMetricsBytes: metrics, observerHeadBytes: head };
  }

  async #observe(url, kind, options) {
    const response = await fetch(url, { signal: AbortSignal.timeout(4000), ...options });
    const body = await response.text();
    this.observerBytes[kind] += Buffer.byteLength(body);
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return body;
  }

  async #statusLoop() {
    if (!this.handle.statusUrl) return;
    while (!this.stopped) {
      if (!this.quiet) {
        this.statusPoll = this.#readStatus().catch(() => {});
        await this.statusPoll;
      }
      const ready = this.milestones.first_balance && (!this.waitForHosted || this.milestones.hosted_all_current);
      await sleep(ready ? this.sampleIntervalMs : this.statusIntervalMs);
    }
  }

  async #readStatus() {
    const s = JSON.parse(await this.#observe(this.handle.statusUrl, 'status'));
    this.last.status = s;
    const observedMs = now();
    this.milestone('http_listening', undefined, observedMs);
    if (s.startupStage !== this.last.stage) {
      this.timeline.write({ type: 'stage', arm: this.arm, stage: s.startupStage, from: this.last.stage ?? null, startMs: observedMs });
      this.last.stage = s.startupStage;
      this.milestone('stage_' + s.startupStage, undefined, observedMs);
    }
    if (s.startupStage === 'execution' || s.startupStage === 'running') {
      this.milestone('checkpoint_accepted', { observedStage: s.startupStage }, observedMs);
    }
    if (s.rpcInitialized) this.milestone('rpc_initialized', undefined, observedMs);
    if (s.finalized) this.milestone('finalized_head_known', { block: s.finalized.blockNumber, slot: s.finalized.beaconSlot }, observedMs);
    if (s.latest?.fresh) this.milestone('latest_head_fresh', { block: s.latest.blockNumber, slot: s.latest.beaconSlot }, observedMs);
    const hosted = s.hostedAccounts ?? [];
    for (const h of hosted) {
      const key = 'hosted:' + h.address;
      const prev = this.last[key];
      if (h.stage !== prev?.stage || h.current !== prev?.current || h.lastError !== prev?.lastError)
        this.timeline.write({
          type: 'hosted', arm: this.arm, address: h.address, stage: h.stage, current: h.current, block: h.blockNumber,
          storageSlots: h.storageSlots, codeBytes: h.codeBytes, error: h.lastError, startMs: observedMs,
        });
      this.last[key] = h;
      if (h.current) this.milestone('hosted_current:' + h.address, { block: h.blockNumber, storageSlots: h.storageSlots }, observedMs);
    }
    if (hosted.length && hosted.every(h => h.current)) this.milestone('hosted_all_current', { accounts: hosted.length }, observedMs);
  }

  async #readTelemetry(sample) {
    const jobs = [];
    const status = this.last.status;
    if (status) {
      sample.latestBlock = status.latest?.blockNumber;
      sample.finalizedBlock = status.finalized?.blockNumber;
      sample.hostedSlots = status.hostedAccounts?.reduce((sum, h) => sum + h.storageSlots, 0);
      sample.ready = Number(status.rpcInitialized && status.latest?.fresh === true);
    }
    if (this.peerMetrics && this.handle.metricsUrl) jobs.push(this.#observe(this.handle.metricsUrl, 'metrics').then(text => {
      const lines = text.split('\n');
      sample.peers = {
        beacon: metric(lines, 'nethermind_light_client_peers', { layer: 'beacon' }),
        execution: metric(lines, 'nethermind_light_client_peers', { layer: 'execution' }),
        snap: metric(lines, 'nethermind_light_client_peers', { layer: 'snap' }),
      };
      sample.latestBlock = metric(lines, 'nethermind_light_client_head_block_number', { head: 'latest' });
      sample.finalizedBlock = metric(lines, 'nethermind_light_client_head_block_number', { head: 'finalized' });
      sample.hostedSlots = metric(lines, 'nethermind_light_client_hosted_storage_slots', {});
      sample.ready = metric(lines, 'nethermind_light_client_ready', {});
      sample.processWorkingSetBytes = metric(lines, 'process_working_set_bytes', {});
      sample.processPrivateBytes = metric(lines, 'process_private_memory_bytes', {});
      sample.managedMemoryBytes = metric(lines, 'dotnet_total_memory_bytes', {});
    }));
    else if (!this.handle.statusUrl && this.handle.url && this.milestones.first_balance) jobs.push(this.#observe(this.handle.url, 'head', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
    }).then(JSON.parse).then(j => { if (j.result) sample.latestBlock = Number(j.result); }));
    if (this.reference && this.milestones.first_balance) jobs.push(this.reference.call('eth_blockNumber', [], { allowError: true, timeoutMs: 4000 }).then(r => {
      if (r.result) sample.referenceBlock = Number(r.result);
    }));
    await Promise.allSettled(jobs);
  }

  async #readResourceSample(sample) {
    if (!this.handle.container) return;
    try {
      const { id, name } = this.handle.container;
      const counters = this.readResources ? await this.readResources(id) : await readCliStats(name);
      const previous = this.last.resourceSample;
      const elapsedMs = counters.observedMs - previous?.observedMs;
      if (elapsedMs > 0 && counters.cpuTimeNs >= previous.cpuTimeNs) {
        counters.cpuPercent = (counters.cpuTimeNs - previous.cpuTimeNs) / (elapsedMs * 10_000);
      }
      this.last.resourceSample = counters;
      Object.assign(sample, counters, this.#observerCounters());
    } catch (error) {
      sample.resourceError = error.message;
    }
  }

  async #sampleLoop() {
    while (!this.stopped) {
      const sample = { type: 'sample', arm: this.arm, startMs: now() };
      this.telemetryPoll = this.quiet ? undefined : this.#readTelemetry(sample);
      await Promise.all([this.telemetryPoll, this.#readResourceSample(sample)]);
      if (sample.observerResponseBytes === undefined) Object.assign(sample, this.#observerCounters());
      this.timeline.write(sample);
      await sleep(this.sampleIntervalMs);
    }
  }
}

const quantity = /^0x(?:0|[1-9a-fA-F][0-9a-fA-F]{0,63})$/;

/** Times the first well-formed balance response and its request without asserting how it was verified. */
export async function waitUntilServing(client, monitor, account, { timeoutMs, pollMs = 1000 }) {
  const deadline = now() + timeoutMs;
  let attempts = 0;
  while (now() < deadline) {
    attempts++;
    const r = await client.call('eth_getBalance', [account, 'latest'], {
      step: 'first-balance-probe', allowError: true, timeoutMs: Math.min(30_000, Math.max(1, Math.ceil(deadline - now()))),
    });
    if (r.endMs <= deadline && typeof r.result === 'string' && quantity.test(r.result)) {
      monitor.milestone('first_balance_request', { attempts }, r.startMs);
      monitor.milestone('first_balance', { balance: r.result, attempts }, r.endMs);
      return true;
    }
    const remainingMs = deadline - now();
    if (remainingMs > 0 && pollMs > 0) await sleep(Math.min(pollMs, remainingMs));
  }
  return false;
}
