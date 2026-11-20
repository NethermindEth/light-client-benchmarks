// Starts targets (Docker containers or remote endpoints), records their lifetime milestones and
// samples peers, heads and container resources while scenarios run.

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
  if (target.kind !== 'docker') throw new Error(`Unsupported target kind ${target.kind}`);

  const rpcPort = 28545 + index * 10;
  const p2pBase = 39000 + index * 10;
  const name = `lcb-${runId}-${target.id}`.toLowerCase().replace(/[^a-z0-9_.-]/g, '-');
  const ports = target.ports ?? { rpc: 8545, tcp: [30303, 9050], udp: [30303, 9050, 9051] };
  const portArgs = ['-p', `127.0.0.1:${rpcPort}:${ports.rpc}`];
  ports.tcp.forEach((p, i) => portArgs.push('-p', `${p2pBase + i}:${p}/tcp`));
  ports.udp.forEach((p, i) => portArgs.push('-p', `${p2pBase + i}:${p}/udp`));
  const envArgs = Object.entries(target.env ?? {}).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
  const args = expandArgs(target.args ?? [], vars);
  const startedMs = now();
  const id = await docker('run', '-d', '--name', name, ...portArgs, ...envArgs, ...(target.dockerArgs ?? []), target.image, ...args);
  const base = `http://127.0.0.1:${rpcPort}`;
  return {
    url: base,
    wsUrl: target.wsPath ? `ws://127.0.0.1:${rpcPort}${target.wsPath}` : undefined,
    statusUrl: target.statusPath ? base + target.statusPath : undefined,
    metricsUrl: target.metricsPath ? base + target.metricsPath : undefined,
    container: { id, name, image: target.image, args },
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

async function get(url, as) {
  const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return as === 'json' ? res.json() : res.text();
}

const metric = (text, name, labels) => {
  const line = text.split('\n').find(l => l.startsWith(name + '{') && Object.entries(labels).every(([k, v]) => l.includes(`${k}="${v}"`)));
  return line ? Number(line.slice(line.lastIndexOf(' ') + 1)) : undefined;
};

const parseBytes = s => {
  const m = /^([\d.]+)\s*([kKMGT]?i?B)$/.exec(s.trim());
  if (!m) return undefined;
  const unit = { B: 1, kB: 1e3, KB: 1e3, KiB: 1024, MB: 1e6, MiB: 1024 ** 2, GB: 1e9, GiB: 1024 ** 3, TB: 1e12, TiB: 1024 ** 4 }[m[2]];
  return Number(m[1]) * (unit ?? 1);
};

/**
 * Monitors one target: milestones from /status (startup stage, RPC initialized, fresh head, hosted
 * accounts) and periodic samples from /metrics, `docker stats` and the reference head.
 */
export class TargetMonitor {
  constructor({ arm, handle, timeline, reference, statusIntervalMs = 500, sampleIntervalMs = 5000 }) {
    Object.assign(this, { arm, handle, timeline, reference, statusIntervalMs, sampleIntervalMs });
    this.milestones = {};
    this.last = {};
    this.stopped = false;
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

  async #statusLoop() {
    if (!this.handle.statusUrl) return;
    while (!this.stopped) {
      try {
        const s = await get(this.handle.statusUrl, 'json');
        this.milestone('http_listening');
        if (s.startupStage !== this.last.stage) {
          this.timeline.write({ type: 'stage', arm: this.arm, stage: s.startupStage, from: this.last.stage ?? null, startMs: now() });
          this.last.stage = s.startupStage;
          this.milestone(`stage_${s.startupStage}`);
        }
        if (s.rpcInitialized) this.milestone('rpc_initialized');
        if (s.finalized) this.milestone('finalized_head_known', { block: s.finalized.blockNumber });
        if (s.latest?.fresh) this.milestone('latest_head_fresh', { block: s.latest.blockNumber });
        const hosted = s.hostedAccounts ?? [];
        for (const h of hosted) {
          const key = `hosted:${h.address}`;
          const prev = this.last[key];
          if (h.stage !== prev?.stage || h.current !== prev?.current || h.lastError !== prev?.lastError)
            this.timeline.write({
              type: 'hosted', arm: this.arm, address: h.address, stage: h.stage, current: h.current, block: h.blockNumber,
              storageSlots: h.storageSlots, codeBytes: h.codeBytes, error: h.lastError, startMs: now(),
            });
          this.last[key] = h;
          if (h.current) this.milestone(`hosted_current:${h.address}`, { block: h.blockNumber, storageSlots: h.storageSlots });
        }
        if (hosted.length && hosted.every(h => h.current)) this.milestone('hosted_all_current', { accounts: hosted.length });
      } catch { }
      await sleep(this.statusIntervalMs);
    }
  }

  async #sampleLoop() {
    while (!this.stopped) {
      const sample = { type: 'sample', arm: this.arm, startMs: now() };
      const jobs = [];
      if (this.handle.metricsUrl)
        jobs.push(get(this.handle.metricsUrl, 'text').then(t => {
          sample.peers = {
            beacon: metric(t, 'nethermind_light_client_peers', { layer: 'beacon' }),
            execution: metric(t, 'nethermind_light_client_peers', { layer: 'execution' }),
            snap: metric(t, 'nethermind_light_client_peers', { layer: 'snap' }),
          };
          sample.latestBlock = metric(t, 'nethermind_light_client_head_block_number', { head: 'latest' });
          sample.finalizedBlock = metric(t, 'nethermind_light_client_head_block_number', { head: 'finalized' });
          sample.hostedSlots = metric(t, 'nethermind_light_client_hosted_storage_slots', {});
          sample.ready = metric(t, 'nethermind_light_client_ready', {});
        }).catch(() => { }));
      else if (this.handle.url)
        jobs.push(fetch(this.handle.url, {
          method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(4000),
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
        }).then(r => r.json()).then(j => { if (j.result) sample.latestBlock = Number(j.result); }).catch(() => { }));
      if (this.handle.container)
        jobs.push(docker('stats', '--no-stream', '--format', '{{json .}}', this.handle.container.name).then(out => {
          const s = JSON.parse(out);
          const [rx, tx] = s.NetIO.split('/').map(parseBytes);
          Object.assign(sample, { cpuPercent: Number.parseFloat(s.CPUPerc), memBytes: parseBytes(s.MemUsage.split('/')[0]), netRxBytes: rx, netTxBytes: tx });
        }).catch(() => { }));
      if (this.reference)
        jobs.push(this.reference.call('eth_blockNumber', [], { allowError: true, timeoutMs: 4000 }).then(r => {
          if (r.result) sample.referenceBlock = Number(r.result);
        }));
      await Promise.all(jobs);
      this.timeline.write(sample);
      await sleep(this.sampleIntervalMs);
    }
  }
}

/**
 * Waits until a target serves wallet reads by retrying eth_getBalance for the wallet sender once a
 * second, as a wallet does on open. Every attempt is a request in the `lifecycle` lane.
 */
export async function waitUntilServing(client, monitor, account, { timeoutMs, pollMs = 1000 }) {
  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    const r = await client.call('eth_getBalance', [account, 'latest'], { step: 'first-balance-probe', allowError: true, timeoutMs: 30_000 });
    if (r.result !== undefined) {
      monitor.milestone('first_verified_balance', { balance: r.result });
      return true;
    }
    await sleep(pollMs);
  }
  return false;
}
