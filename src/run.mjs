// Runs wallet scenarios and records lifecycle and container resources.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { RpcClient, Timeline, now } from './rpc.mjs';
import { startTarget, stopTarget, TargetMonitor, waitUntilServing, sleep } from './lifecycle.mjs';
import { openDockerSampler } from './docker-resources.mjs';
import { summarize } from './summary.mjs';
import { measureClockOffset } from './clock.mjs';
import { writeReport } from './report.mjs';

import { SCENARIOS } from './scenarios/index.mjs';

// `id@label` runs a scenario again later in the run under its own lane, e.g. a warm reopen.
const DEFAULT_ACTIVE = ['metamask-open', 'kohaku-railgun', 'portfolio-fat', 'dapp-burst', 'metamask-send', 'history-lookups', 'metamask-open@reopen'];
const DEFAULT_PASSIVE = ['metamask-idle', 'realtime-heads'];

const { values: args } = parseArgs({
  options: {
    network: { type: 'string', default: 'sepolia' },
    targets: { type: 'string', default: 'nethermind-lc,nethermind-lc-hosted,publicnode' },
    active: { type: 'string' },
    passive: { type: 'string' },
    broadcast: { type: 'boolean', default: false },
    'idle-ms': { type: 'string', default: '300000' },
    'realtime-ms': { type: 'string', default: '180000' },
    'quiet-ms': { type: 'string', default: '0' },
    'peer-metrics': { type: 'boolean', default: false },
    'ready-timeout-ms': { type: 'string', default: '1200000' },
    'hosted-timeout-ms': { type: 'string', default: '600000' },
    'run-id': { type: 'string' },
    out: { type: 'string', default: 'results' },
    // label=capture-dir pairs for replay@label lanes, e.g. metamask-open=recordings/metamask-13.57.0/02-open-idle
    replay: { type: 'string' },
    'replay-speed': { type: 'string', default: '1' },
    'replay-max-gap-ms': { type: 'string' },
  },
});

const list = (s, d) => (s === undefined ? d : s === '' ? [] : s.split(',').map(x => x.trim()).filter(Boolean));
const cfg = JSON.parse(readFileSync(`config/${args.network}.json`, 'utf8'));
const fat = JSON.parse(readFileSync(`config/${args.network}-fat-accounts.json`, 'utf8'));
const targets = list(args.targets).map(id => JSON.parse(readFileSync(`targets/${id}.json`, 'utf8')));
if (!targets.length || new Set(targets.map(t => t.id)).size !== targets.length) throw new Error('Choose distinct targets');
const active = list(args.active, DEFAULT_ACTIVE);
const passive = list(args.passive, DEFAULT_PASSIVE);
for (const s of [...active, ...passive]) if (!SCENARIOS[s.split('@')[0]]) throw new Error(`Unknown scenario ${s}`);

const options = {
  broadcast: args.broadcast,
  idleMs: Number(args['idle-ms']),
  realtimeMs: Number(args['realtime-ms']),
  quietMs: Number(args['quiet-ms']),
  peerMetrics: args['peer-metrics'],
  replayCaptures: Object.fromEntries(list(args.replay, []).map(p => { const [k, v] = p.split('='); return [`replay@${k}`, v]; })),
  replaySpeed: Number(args['replay-speed']),
  replayMaxGapMs: args['replay-max-gap-ms'] ? Number(args['replay-max-gap-ms']) : undefined,
};
if (!Number.isSafeInteger(options.quietMs) || options.quietMs < 0 || options.quietMs > 0x7fffffff)
  throw new Error('--quiet-ms must be an integer from 0 to 2147483647');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
const runId = args['run-id'] ?? `${stamp}-${args.network}`;
const dir = `${args.out}/${runId}`;
if (!/^[a-z0-9][a-z0-9_.-]*$/i.test(runId)) throw new Error('Invalid run ID');
mkdirSync(args.out, { recursive: true });
mkdirSync(dir);
const timeline = new Timeline(`${dir}/timeline.jsonl`);
const log = (...m) => console.log(new Date().toISOString().slice(11, 19), ...m);

const vars = { network: args.network, personalAccounts: cfg.personalAccounts };
const arms = targets.map(target => ({ target, state: {}, results: [] }));
let cleaningUp = false;
async function cleanup() {
  if (cleaningUp) return;
  cleaningUp = true;
  for (const arm of arms) {
    await arm.monitor?.stop();
    if (arm.handle) {
      mkdirSync(`${dir}/${arm.target.id}`, { recursive: true });
      await stopTarget(arm.handle, `${dir}/${arm.target.id}`);
    }
  }
}
process.on('SIGINT', async () => { log('interrupted, stopping targets'); await cleanup(); process.exit(130); });

const meta = {
  runId, network: args.network, chainId: cfg.chainId, startedUtc: new Date().toISOString(),
  options: { ...options, active, passive },
  host: { platform: `${os.type()} ${os.release()}`, cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, memoryGiB: Math.round(os.totalmem() / 2 ** 30) },
  harnessCommit: tryRun('git', ['rev-parse', '--short', 'HEAD']),
  inputs: {
    harnessSourceSha256: sha256(readdirSync('src', { recursive: true }).filter(p => p.endsWith('.mjs')).sort().map(p =>
      [p.replaceAll('\\', '/'), readFileSync('src/' + p, 'utf8').replaceAll('\r\n', '\n')])),
    networkConfigSha256: sha256(cfg),
    fatAccountsSha256: sha256(fat),
    targetConfigSha256: Object.fromEntries(targets.map(t => [t.id, sha256(t)])),
  },
  reference: new URL(cfg.reference.url).host,
  fatAccountsGenerated: fat.generatedUtc,
  targets: [],
};

try {
  if ([...active, ...passive].some(s => s.split('@')[0] === 'realtime-heads')) meta.clock = await measureClockOffset();
  options.clockOffsetMs = meta.clock?.offsetMs ?? 0;
  if (Object.hasOwn(meta, 'clock')) log(`clock offset ${options.clockOffsetMs} ms (${meta.clock ? 'SNTP ' + meta.clock.host : 'NTP unreachable, assuming 0'})`);
  log(`run ${runId}: starting ${targets.map(t => t.id).join(', ')}`);
  const readResources = targets.some(t => t.kind === 'docker') ? await openDockerSampler().catch(error => {
    log('Docker Engine sampler unavailable:', error.message);
    return undefined;
  }) : undefined;
  meta.containerResourceSampling = readResources ? 'docker-engine' : targets.some(t => t.kind === 'docker') ? 'docker-cli' : null;
  const startup = await Promise.allSettled(arms.map(async (arm, i) => {
    const { target } = arm;
    arm.handle = await startTarget(target, i, runId, vars);
    arm.client = new RpcClient({ arm: target.id, url: arm.handle.url, wsUrl: arm.handle.wsUrl, timeline });
    arm.reference = new RpcClient({ arm: target.id, role: 'reference', url: cfg.reference.url, wsUrl: cfg.reference.wsUrl, timeline });
    arm.monitor = new TargetMonitor({
      arm: target.id, handle: arm.handle, timeline, reference: arm.reference.withScenario('sampler'),
      readResources, peerMetrics: options.peerMetrics, waitForHosted: target.waitForHosted,
    });
    arm.monitor.start();
    const ok = await waitUntilServing(arm.client, arm.monitor, cfg.wallet.sender, { timeoutMs: Number(args['ready-timeout-ms']) });
    await arm.monitor.resourceBoundary('startup-end');
    log(target.id + ': ' + (ok ? 'serving' : 'NOT serving') + ' after ' + (arm.monitor.milestones.first_balance?.sinceStartMs ?? '-') + ' ms');
    if (!ok) arm.failed = 'did not serve a balance before the ready timeout';
    if (ok && target.waitForHosted) {
      const deadline = now() + Number(args['hosted-timeout-ms']);
      while (!arm.monitor.milestones.hosted_all_current && now() < deadline) await sleep(500);
      log(target.id + ': hosted accounts ' + (arm.monitor.milestones.hosted_all_current ? 'current' : 'NOT current'));
    }
  }));
  for (const [i, arm] of arms.entries()) {
    if (startup[i].status === 'rejected') arm.failed = startup[i].reason.message;
    meta.targets.push(describeTarget(arm));
  }
  timeline.write({ type: 'phase', name: 'all-ready', startMs: now() });

  const serving = arms.filter(a => !a.failed);
  const boundary = name => Promise.all(serving.map(arm => arm.monitor.resourceBoundary(name)));
  if (active.length) await boundary('active-start');
  for (const [n, spec] of active.entries()) {
    const rotated = [...serving.slice(n % serving.length), ...serving.slice(0, n % serving.length)];
    for (const arm of rotated) {
      await runScenario(arm, spec);
      await sleep(2000);
    }
  }

  if (active.length) await boundary('active-end');

  if (options.quietMs && serving.length) {
    await Promise.all(serving.map(arm => arm.monitor.pauseObservers()));
    try {
      await boundary('quiet-start');
      timeline.write({ type: 'phase', name: 'quiet', startMs: now() });
      await sleep(options.quietMs);
      await boundary('quiet-end');
    } finally {
      for (const arm of serving) arm.monitor.resumeObservers();
    }
  }

  if (passive.length) {
    await boundary('passive-start');
    timeline.write({ type: 'phase', name: 'passive', startMs: now() });
    await Promise.all(serving.flatMap(arm => passive.map(spec => runScenario(arm, spec))));
    await boundary('passive-end');
  }
} catch (e) {
  log('run failed:', e.stack ?? e.message);
  meta.error = e.message;
} finally {
  await cleanup();
  meta.endedUtc = new Date().toISOString();
  for (const arm of arms) {
    const t = meta.targets.find(x => x.id === arm.target.id);
    if (t) Object.assign(t, { milestones: arm.monitor?.milestones ?? {}, failed: arm.failed ?? null });
  }
  await timeline.close();
  writeFileSync(`${dir}/run.json`, JSON.stringify(meta, null, 2) + '\n');
  const summary = summarize(meta, timeline.events, arms.map(a => ({ id: a.target.id, results: a.results })));
  writeFileSync(`${dir}/summary.json`, JSON.stringify(summary, null, 2) + '\n');
  writeReport(dir, meta, summary, timeline.events);
  log(`results in ${dir}`);
}

async function runScenario(arm, spec) {
  const [id] = spec.split('@');
  const scenario = SCENARIOS[id];
  const lane = spec;
  const ctx = {
    client: arm.client.withScenario(lane),
    reference: arm.target.kind === 'remote' && arm.target.url === cfg.reference.url ? null : arm.reference.withScenario(lane),
    cfg, fat, options, state: arm.state, target: arm.target, lane,
  };
  const startMs = now();
  timeline.write({ type: 'scenario-start', arm: arm.target.id, scenario: lane, startMs });
  log(`${arm.target.id}: ${lane} ...`);
  let outcome;
  try {
    outcome = await scenario.run(ctx);
  } catch (e) {
    outcome = { metrics: {}, error: e.message };
  }
  const endMs = now();
  const result = { arm: arm.target.id, scenario: lane, startMs, endMs, durationMs: Math.round(endMs - startMs), ...outcome };
  timeline.write({ type: 'scenario', ...result });
  arm.results.push(result);
  log(`${arm.target.id}: ${lane} ${result.durationMs} ms ${result.error ? 'ERROR ' + result.error : ''} ${JSON.stringify(result.metrics)}`);
}

function describeTarget(arm) {
  const { target, handle } = arm;
  const d = { id: target.id, label: target.label, description: target.description, kind: target.kind, source: target.source ?? null };
  if (target.kind === 'docker') {
    d.image = target.image;
    d.args = handle?.container?.args;
    d.imageId = handle?.container?.imageId;
  } else d.url = new URL(target.url).host;
  return d;
}

function sha256(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function tryRun(cmd, a) {
  try { return execFileSync(cmd, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}
