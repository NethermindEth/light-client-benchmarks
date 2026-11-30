// Renders a self-contained HTML report (results/<run>/report.html) from a run's metadata, summary
// and timeline. Usage to regenerate: node src/report.mjs results/<run-id>

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SCENARIOS } from './scenarios/index.mjs';

const KEEP = new Set(['rpc', 'milestone', 'stage', 'scenario', 'scenario-start', 'sample', 'hosted', 'notification', 'phase']);

function compact(events) {
  return events.filter(e => KEEP.has(e.type)).map(e => {
    const { params, result, bytes, transport, note, items, ...rest } = e;
    if (e.type === 'rpc') {
      const resultText = typeof result === 'string' || result == null ? result : JSON.stringify(result);
      return { ...rest, params: params?.slice(0, 160), result: resultText?.slice(0, 80), transport };
    }
    if (e.type === 'scenario') return { type: e.type, arm: e.arm, scenario: e.scenario, startMs: e.startMs, endMs: e.endMs };
    return rest;
  });
}

export function writeReport(dir, meta, summary, events) {
  const scenarios = Object.fromEntries(Object.values(SCENARIOS).map(s => [s.id, { title: s.title, description: s.description, passive: Boolean(s.passive) }]));
  const data = JSON.stringify({ meta, summary, scenarios, events: compact(events) }).replace(/</g, '\\u003c');
  writeFileSync(`${dir}/report.html`, TEMPLATE.replace('__DATA__', data));
}

const TEMPLATE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Light client benchmarks</title>
<style>
:root {
  color-scheme: light;
  --page: #f9f9f7; --surface: #fcfcfb; --ink: #0b0b0b; --ink-2: #52514e; --muted: #898781;
  --grid: #e1e0d9; --axis: #c3c2b7; --border: rgba(11,11,11,0.10);
  --s1: #2a78d6; --s2: #eb6834; --s3: #1baf7a; --s4: #eda100; --s5: #7c48b8;
  --critical: #d03b3b; --good: #006300;
  --st1: #86b6ef; --st2: #3987e5; --st3: #256abf; --st4: #104281;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --page: #0d0d0d; --surface: #1a1a19; --ink: #f0efec; --ink-2: #c3c2b7; --muted: #898781;
    --grid: #2c2c2a; --axis: #383835; --border: rgba(255,255,255,0.10);
    --s1: #3987e5; --s2: #d95926; --s3: #199e70; --s4: #c98500; --s5: #a97ce3;
    --critical: #d03b3b; --good: #0ca30c;
    --st1: #184f95; --st2: #256abf; --st3: #3987e5; --st4: #86b6ef;
  }
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --page: #0d0d0d; --surface: #1a1a19; --ink: #f0efec; --ink-2: #c3c2b7; --muted: #898781;
  --grid: #2c2c2a; --axis: #383835; --border: rgba(255,255,255,0.10);
  --s1: #3987e5; --s2: #d95926; --s3: #199e70; --s4: #c98500; --s5: #a97ce3;
  --critical: #d03b3b; --good: #0ca30c;
  --st1: #184f95; --st2: #256abf; --st3: #3987e5; --st4: #86b6ef;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--page); color: var(--ink); font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 1240px; margin: 0 auto; padding: 24px 16px 64px; }
h1 { font-size: 24px; margin: 0 0 4px; }
h2 { font-size: 18px; margin: 40px 0 8px; }
h3 { font-size: 15px; margin: 24px 0 6px; }
p, li { color: var(--ink-2); max-width: 80ch; }
.sub { color: var(--muted); font-size: 13px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin: 12px 0; overflow-x: auto; }
table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--grid); vertical-align: top; }
th { color: var(--ink-2); font-weight: 600; font-size: 13px; }
td.num, th.num { text-align: right; white-space: nowrap; }
td.best { font-weight: 700; }
td.bad { color: var(--critical); }
.swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: baseline; }
.legend { display: flex; flex-wrap: wrap; gap: 16px; font-size: 13px; color: var(--ink-2); margin: 4px 0 8px; }
svg text { fill: var(--ink-2); font: 11px system-ui, -apple-system, "Segoe UI", sans-serif; }
svg .axis text { fill: var(--muted); }
svg .grid line { stroke: var(--grid); }
svg .baseline { stroke: var(--axis); }
#tip { position: fixed; pointer-events: none; z-index: 10; background: var(--surface); color: var(--ink); border: 1px solid var(--border);
  border-radius: 8px; padding: 8px 10px; font-size: 12px; max-width: 420px; box-shadow: 0 4px 16px rgba(0,0,0,0.15); display: none; white-space: pre-wrap; word-break: break-word; }
code { font-size: 12px; }
details summary { cursor: pointer; color: var(--ink-2); }
.err { color: var(--critical); }
</style>
</head>
<body>
<main id="app"></main>
<div id="tip" role="tooltip"></div>
<script>
const D = __DATA__;
const { meta, summary, scenarios, events } = D;
const app = document.getElementById('app');
const arms = meta.targets.map(t => t.id);
const armColor = id => 'var(--s' + (arms.indexOf(id) % 5 + 1) + ')';
const label = id => meta.targets.find(t => t.id === id)?.label ?? id;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtMs = ms => ms == null ? '–' : ms >= 10000 ? (ms / 1000).toFixed(1) + ' s' : ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : Math.round(ms) + ' ms';
const fmtMetric = (k, v) => v == null ? '–' : /Ms$/.test(k) && typeof v === 'number' ? fmtMs(v) : k === 'availability' ? (v * 100).toFixed(1) + '%' : String(v);
const metricList = m => Object.entries(m ?? {}).map(([k, v]) => '<span style="white-space:nowrap">' + esc(k.replace(/Ms$/, '')) + ' <b>' + esc(fmtMetric(k, v)) + '</b></span>').join(' · ');
const fmtS = ms => ms == null ? '–' : (ms / 1000).toFixed(1) + ' s';
const fmtMiB = bytes => bytes == null ? '–' : (bytes / 2 ** 20).toFixed(2) + ' MiB';
const tips = [];
const tip = text => { tips.push(text); return 'data-tip="' + (tips.length - 1) + '"'; };
const swatch = id => '<span class="swatch" style="background:' + armColor(id) + '"></span>';
const section = (title, html, intro) => { app.insertAdjacentHTML('beforeend', '<h2>' + title + '</h2>' + (intro ? '<p>' + intro + '</p>' : '') + html); };
const card = html => '<div class="card">' + html + '</div>';
const runStart = Math.min(...events.filter(e => e.type === 'milestone' && e.name === 'started').map(e => e.startMs));
const runEnd = Math.max(...events.map(e => e.endMs ?? e.startMs));

// ---- header
app.insertAdjacentHTML('beforeend',
  '<h1>Light client benchmarks</h1>' +
  '<div class="sub">Run <code>' + esc(meta.runId) + '</code> · ' + esc(meta.network) + ' · ' + esc(meta.startedUtc) + ' → ' + esc(meta.endedUtc) +
  ' · harness ' + esc(meta.harnessCommit ?? '?') + ' · host ' + esc(meta.host.platform) + ', ' + meta.host.cpus + ' CPUs, ' + meta.host.memoryGiB + ' GiB</div>' +
  '<p>Targets launch concurrently. The harness records the first successful balance response, runs the active scenarios in rotating order, then runs the liveness scenarios. Reference reads and receipt polling go to <code>' + esc(meta.reference) + '</code>.</p>' +
  card('<table><thead><tr><th>Target</th><th>What it is</th><th>Build</th></tr></thead><tbody>' + meta.targets.map(t =>
    '<tr><td>' + swatch(t.id) + '<b>' + esc(t.label) + '</b><br><span class="sub">' + esc(t.id) + '</span></td><td>' + esc(t.description) + '</td><td class="sub">' +
    (t.image ? esc(t.image) + (t.imageId ? '<br><code>' + esc(t.imageId.slice(0, 23)) + '</code>' : '') + (t.source ? '<br>' + esc(t.source.repo) + '@' + esc(t.source.commit) : '') + '<br>args: <code>' + esc((t.args ?? []).join(' ')) + '</code>' : esc(t.url)) +
    (t.failed ? '<br><span class="err">' + esc(t.failed) + '</span>' : '') + '</td></tr>').join('') + '</tbody></table>'));

// ---- at a glance
const A = summary.arms;
const firstBalanceKey = a => A[a].milestones.first_balance != null ? 'first_balance' : 'first_verified_balance';
const firstBalanceMs = a => A[a].milestones[firstBalanceKey(a)];
const sc = (arm, s) => A[arm]?.scenarios?.[s];
const rows = [
  ['Lifecycle', null],
  ['HTTP listening', a => A[a].milestones.http_listening, fmtS],
  ['CL checkpoint accepted (observed)', a => A[a].milestones.checkpoint_accepted, fmtS],
  ['Finalized EL head known (observed)', a => A[a].milestones.finalized_head_known, fmtS],
  ['RPC initialized', a => A[a].milestones.rpc_initialized, fmtS],
  ['Fresh authenticated head', a => A[a].milestones.latest_head_fresh, fmtS],
  ['Successful balance request sent', a => A[a].milestones.first_balance_request, fmtMs, 'none'],
  ['First balance', firstBalanceMs, fmtMs, 'none',
    a => fmtMs(firstBalanceMs(a)) + (meta.targets.find(t => t.id === a)?.kind === 'remote' && firstBalanceMs(a) != null ? ' (remote probe)' : '')],
  ['Hosted accounts current', a => A[a].milestones.hosted_all_current, fmtS],
  ['Wallet open (cold)', null],
  ['Balances shown', a => sc(a, 'metamask-open')?.metrics.balancesShownMs, fmtMs],
  ['Portfolio complete', a => sc(a, 'metamask-open')?.metrics.portfolioCompleteMs, fmtMs],
  ['Wallet reopen (warm)', null],
  ['Balances shown', a => sc(a, 'metamask-open@reopen')?.metrics.balancesShownMs, fmtMs],
  ['Portfolio complete', a => sc(a, 'metamask-open@reopen')?.metrics.portfolioCompleteMs, fmtMs],
  ['Kohaku Railgun', null],
  ['Railgun log scan (3,600 blocks)', a => sc(a, 'kohaku-railgun')?.metrics.railgunScanMs, fmtMs],
  ['Shield ready to sign', a => sc(a, 'kohaku-railgun')?.metrics.shieldReadyMs, fmtMs],
  ['Portfolio over fat accounts', null],
  ['Individual balanceOf (32, concurrency 4)', a => { const m = sc(a, 'portfolio-fat')?.metrics; return m && m.individualBalancesMs - m.accountsMs; }, fmtMs],
  ['Whole scenario', a => sc(a, 'portfolio-fat')?.durationMs, fmtMs],
  ['Cross-check mismatches', a => { const m = sc(a, 'portfolio-fat')?.metrics; return m?.crossChecked ? m.crossCheckMismatches : null; }, v => v ?? '–', 'bad'],
  ['Dapp burst', null],
  ['16-call batch', a => sc(a, 'dapp-burst')?.metrics.batchMs, fmtMs],
  ['50 concurrent reads', a => sc(a, 'dapp-burst')?.metrics.burstMs, fmtMs],
  ['Failed requests', a => sc(a, 'dapp-burst')?.metrics.failedRequests, v => v ?? '–', 'bad'],
  ['Send ETH', null],
  ['Prepared (nonce, gas, fees)', a => sc(a, 'metamask-send')?.metrics.preparedMs, fmtMs],
  ['eth_sendRawTransaction', a => { const m = sc(a, 'metamask-send')?.metrics; return m?.sentMs != null ? m.sentMs - m.signedMs : null; }, fmtMs],
  ['Receipt seen on target', a => sc(a, 'metamask-send')?.metrics.receiptOnTargetMs, fmtMs],
  ['Receipt seen on reference', a => sc(a, 'metamask-send')?.metrics.receiptOnReferenceMs, fmtMs, 'none'],
  ['History lookups', a => sc(a, 'history-lookups')?.durationMs, fmtMs],
  ['Liveness', null],
  ['Idle availability', a => sc(a, 'metamask-idle')?.metrics.availability, v => v == null ? '–' : (v * 100).toFixed(1) + '%', 'high'],
  ['Head lag vs reference, median (blocks)', a => sc(a, 'metamask-idle')?.metrics.headLagMedian, v => v ?? '–'],
  ['newHeads delay after block time, p50', a => sc(a, 'realtime-heads')?.metrics.headDelayP50Ms, fmtMs],
  ['Missed heads / logs vs reference', a => { const m = sc(a, 'realtime-heads')?.metrics; return m ? m.missedHeads + m.missedLogs : null; }, a => a ?? '–', 'bad', a => { const m = sc(a, 'realtime-heads')?.metrics; return m ? m.missedHeads + ' / ' + m.missedLogs + ' (of ' + m.comparedHeads + ' / ' + m.comparedLogs + ')' : '–'; }],
  ['Totals', null],
  ['Measured requests / failed', a => A[a].requests.failed, v => v, 'bad', a => A[a].requests.total + ' / ' + A[a].requests.failed],
  ['RPC items / failed', a => A[a].requests.failedItems, v => v, 'bad', a => A[a].requests.items == null ? '–' : A[a].requests.items + ' / ' + A[a].requests.failedItems],
  ['Peak sampled memory', a => A[a].resources.memMaxMiB, v => v == null ? '–' : v + ' MiB'],
  ['Working set near 10 min', a => A[a].resources.tenMinuteSample?.memBytes, fmtMiB, 'none', a => {
    const sample = A[a].resources.tenMinuteSample;
    return sample ? fmtMiB(sample.memBytes) + ' at +' + fmtS(sample.sinceStartMs) : '–';
  }],
  ['Average CPU', a => A[a].resources.cpuAvgPercent, v => v == null ? '–' : v + '%'],
  ['Network received', a => A[a].resources.netRxMiB, v => v == null ? '–' : v + ' MiB'],
];
let glance = '<table><thead><tr><th>Measure</th>' + arms.map(a => '<th class="num">' + swatch(a) + esc(label(a)) + '</th>').join('') + '</tr></thead><tbody>';
for (const [name, get, fmt, mode, show] of rows) {
  if (!get) { glance += '<tr><th colspan="' + (arms.length + 1) + '" style="padding-top:14px">' + name + '</th></tr>'; continue; }
  const vals = arms.map(a => { try { return A[a] ? get(a) : null; } catch { return null; } });
  const finite = vals.filter((v, i) => typeof v === 'number' && Number.isFinite(v) && !A[arms[i]]?.failed);
  const best = mode === 'none' || finite.length < 2 ? null : mode === 'high' ? Math.max(...finite) : Math.min(...finite);
  glance += '<tr><td>' + name + '</td>' + vals.map((v, i) => {
    const cls = ['num'];
    if (best != null && v === best && !A[arms[i]]?.failed && new Set(finite).size > 1) cls.push('best');
    if (mode === 'bad' && v > 0) cls.push('bad');
    if (A[arms[i]]?.failed && v == null && !name.startsWith('HTTP') && !name.startsWith('Peak') && !name.startsWith('Average') && !name.startsWith('Network')) return '<td class="num bad">not serving</td>';
    return '<td class="' + cls.join(' ') + '">' + esc(show ? show(arms[i]) : fmt(v)) + '</td>';
  }).join('') + '</tr>';
}
glance += '</tbody></table>';
section('At a glance', card(glance), 'Bold marks the best value in a row; red marks failures. Container lifecycle times start at the first launch. A remote target starts at its first probe. Scenario times are wall time on the client side, including concurrency.');

// ---- SVG helpers
function axisTicks(max, n = 6) {
  const raw = max / n, mag = 10 ** Math.floor(Math.log10(raw || 1));
  const step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw) ?? mag * 10;
  const t = []; for (let v = 0; v <= max + 1e-9; v += step) t.push(v); return t;
}
// main padding (2×16) + card padding and border (2×17)
const W = () => Math.max(520, app.clientWidth - 70);

// ---- lifecycle
(function lifecycle() {
  const stageOrder = ['checkpoint', 'beacon', 'bootstrap', 'execution'];
  const stageFill = s => 'var(--st' + (stageOrder.indexOf(s) + 1) + ')';
  const lc = arms.filter(a => events.some(e => e.type === 'stage' && e.arm === a));
  if (!lc.length) return;
  const startOf = a => events.find(e => e.type === 'milestone' && e.arm === a && e.name === 'started').startMs;
  const ms = a => A[a].milestones;
  const lastSeen = a => Math.max(...events.filter(e => e.arm === a && (e.type === 'sample' || e.type === 'stage')).map(e => e.startMs)) - startOf(a);
  const endOf = a => firstBalanceMs(a) ?? lastSeen(a);
  const maxMs = Math.max(...lc.map(a => Math.max(endOf(a), ms(a).hosted_all_current ?? 0, ms(a).stage_running ?? 0))) * 1.05 || 1;
  const w = W(), left = 190, right = 80, rowH = 64, h = lc.length * rowH + 40;
  const x = v => left + (v / maxMs) * (w - left - right);
  let svg = '<svg width="' + w + '" height="' + h + '" role="img" aria-label="Startup stages per target">';
  svg += '<g class="axis grid">' + axisTicks(maxMs / 1000).map(s => '<line x1="' + x(s * 1000) + '" x2="' + x(s * 1000) + '" y1="10" y2="' + (h - 24) + '"/><text x="' + x(s * 1000) + '" y="' + (h - 8) + '" text-anchor="middle">' + s + ' s</text>').join('') + '</g>';
  lc.forEach((a, i) => {
    const y = 14 + i * rowH, t0 = startOf(a);
    svg += '<text x="0" y="' + (y + 16) + '">' + esc(label(a)).slice(0, 30) + '</text>';
    const st = events.filter(e => e.type === 'stage' && e.arm === a);
    st.forEach((s, j) => {
      if (s.stage === 'running') return;
      const from = s.startMs - t0, to = st[j + 1] ? st[j + 1].startMs - t0 : endOf(a);
      svg += '<rect x="' + x(from) + '" y="' + y + '" width="' + Math.max(2, x(to) - x(from) - 2) + '" height="22" rx="3" fill="' + stageFill(s.stage) + '" ' +
        tip(label(a) + '\nstage ' + s.stage + ': ' + fmtS(from) + ' → ' + fmtS(to) + ' (' + fmtMs(to - from) + ')') + '/>';
    });
    if (A[a].failed) svg += '<text x="' + (x(endOf(a)) + 6) + '" y="' + (y + 15) + '" style="fill:var(--critical)">✕ not serving after ' + fmtS(endOf(a)) + '</text>';
    const marks = [['http_listening', 'HTTP'], ['checkpoint_accepted', 'checkpoint'], ['finalized_head_known', 'finalized EL head'], ['rpc_initialized', 'RPC'], ['latest_head_fresh', 'fresh head'], ['first_balance_request', 'balance request'], [firstBalanceKey(a), 'balance'], ['hosted_all_current', 'hosted']];
    marks.forEach(([k, name]) => {
      const v = ms(a)[k]; if (v == null) return;
      svg += '<g ' + tip(label(a) + '\n' + name + ' at ' + fmtS(v)) + '><line x1="' + x(v) + '" x2="' + x(v) + '" y1="' + (y - 2) + '" y2="' + (y + 30) + '" stroke="var(--ink)" stroke-width="2"/>' +
        '<rect x="' + (x(v) - 6) + '" y="' + (y - 4) + '" width="12" height="38" fill="transparent"/>' +
        (k === firstBalanceKey(a) || k === 'hosted_all_current' ? '<text x="' + (x(v) + 4) + '" y="' + (y + (k === 'hosted_all_current' ? 52 : 40)) + '">' + name + ' ' + fmtS(v) + '</text>' : '') + '</g>';
    });
  });
  svg += '</svg>';
  const legend = '<div class="legend">' + stageOrder.map(s => '<span><span class="swatch" style="background:' + stageFill(s) + '"></span>' + s + '</span>').join('') + '<span>│ vertical ticks: HTTP listening, RPC initialized, fresh head, first verified balance, hosted accounts current</span></div>';
  section('Lifecycle: from container start to serving', card(legend + svg),
    'Startup stages come from <code>/status</code>, polled every 500 ms. "First verified balance" is when <code>eth_getBalance</code> for the wallet, retried once per second like a wallet does, first succeeded.');
})();

// ---- full-run timeline
(function overview() {
  const w = W(), left = 170, right = 16;
  const span = runEnd - runStart;
  const x = t => left + ((t - runStart) / span) * (w - left - right);
  let html = '<div class="legend">' + arms.map(a => '<span>' + swatch(a) + esc(label(a)) + '</span>').join('') + '<span><span class="swatch" style="background:var(--critical)"></span>failed request (✕)</span><span>dots: WebSocket notifications · vertical lines: milestones</span></div>';
  for (const a of arms) {
    const evs = events.filter(e => e.arm === a && (e.type === 'rpc' || e.type === 'notification') && e.scenario !== 'sampler');
    const lanes = [...new Set(evs.map(e => e.scenario))];
    const laneH = 18, h = lanes.length * laneH + 34;
    let svg = '<svg width="' + w + '" height="' + h + '" role="img" aria-label="Request timeline for ' + esc(label(a)) + '">';
    svg += '<g class="axis grid">' + axisTicks(span / 60000).map(m => { const t = runStart + m * 60000; return '<line x1="' + x(t) + '" x2="' + x(t) + '" y1="0" y2="' + (h - 20) + '"/><text x="' + x(t) + '" y="' + (h - 6) + '" text-anchor="middle">' + m + ' min</text>'; }).join('') + '</g>';
    lanes.forEach((l, i) => {
      const y = i * laneH + 4;
      svg += '<text x="0" y="' + (y + 11) + '">' + esc(l).slice(0, 26) + '</text>';
      for (const e of evs.filter(e => e.scenario === l)) {
        const role = e.role === 'reference' ? ' (reference)' : '';
        const t = (e.method ?? e.step) + role + '\n' + (e.step && e.step !== e.method ? 'step: ' + e.step + '\n' : '') + 'at +' + fmtS(e.startMs - runStart) + ' · ' + fmtMs(e.durationMs) +
          (e.ok ? (e.result ? '\n→ ' + e.result : '') : '\n✕ ' + e.errorCode + ': ' + e.error);
        if (e.type === 'notification') { svg += '<circle cx="' + x(e.startMs) + '" cy="' + (y + 7) + '" r="2.5" fill="' + armColor(a) + '" opacity="' + (e.role === 'reference' ? 0.35 : 1) + '" ' + tip(t) + '/>'; continue; }
        const x0 = x(e.startMs), x1 = Math.max(x0 + 2, x(e.endMs));
        const fill = e.ok ? armColor(a) : 'var(--critical)';
        svg += '<rect x="' + x0 + '" y="' + (y + 2) + '" width="' + (x1 - x0) + '" height="10" rx="2" fill="' + fill + '" opacity="' + (e.role === 'reference' ? 0.35 : 0.9) + '" ' + tip(t) + '/>';
        if (!e.ok) svg += '<text x="' + x0 + '" y="' + (y + 1) + '" fill="var(--critical)" style="fill:var(--critical);font-size:9px">✕</text>';
      }
    });
    for (const m of events.filter(e => e.type === 'milestone' && e.arm === a && [firstBalanceKey(a), 'hosted_all_current', 'rpc_initialized'].includes(e.name)))
      svg += '<line x1="' + x(m.startMs) + '" x2="' + x(m.startMs) + '" y1="0" y2="' + (h - 20) + '" stroke="var(--ink-2)" stroke-dasharray="3 3" ' + tip(label(a) + '\n' + m.name + ' at +' + fmtS(m.sinceStartMs)) + '/>';
    svg += '</svg>';
    html += '<h3>' + swatch(a) + esc(label(a)) + '</h3>' + svg;
  }
  section('Whole-run timeline', card(html), 'Each bar is one request from start to response; hover for method, step, timing and result. Faded marks are reference requests (cross-checks and receipt polling). Scenarios are short against the whole run; the per-scenario waterfalls below show them in detail.');
})();

// ---- line charts over time (peers, head lag)
function lineChart(title, intro, value, unit) {
  const w = W(), left = 50, right = 120, h = 220, top = 10, bottom = 28;
  const series = arms.map(a => ({ a, pts: events.filter(e => e.type === 'sample' && e.arm === a).map(e => [e.observedMs ?? e.startMs, value(e)]).filter(p => Number.isFinite(p[1])).sort((a, b) => a[0] - b[0]) })).filter(s => s.pts.length > 1);
  if (!series.length) return;
  const max = Math.max(1, ...series.flatMap(s => s.pts.map(p => p[1]))) * 1.1;
  const span = runEnd - runStart;
  const x = t => left + ((t - runStart) / span) * (w - left - right);
  const y = v => top + (1 - v / max) * (h - top - bottom);
  let svg = '<svg width="' + w + '" height="' + h + '" role="img" aria-label="' + esc(title) + '">';
  svg += '<g class="axis grid">' + axisTicks(max, 4).map(v => '<line x1="' + left + '" x2="' + (w - right) + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text x="' + (left - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + v + '</text>').join('') +
    axisTicks(span / 60000).map(m => '<text x="' + x(runStart + m * 60000) + '" y="' + (h - 8) + '" text-anchor="middle">' + m + ' min</text>').join('') + '</g>';
  svg += '<line class="baseline" x1="' + left + '" x2="' + (w - right) + '" y1="' + y(0) + '" y2="' + y(0) + '"/>';
  for (const s of series) {
    svg += '<polyline fill="none" stroke="' + armColor(s.a) + '" stroke-width="2" stroke-linejoin="round" points="' + s.pts.map(p => x(p[0]) + ',' + y(p[1])).join(' ') + '"/>';
    for (const p of s.pts) svg += '<circle cx="' + x(p[0]) + '" cy="' + y(p[1]) + '" r="6" fill="transparent" ' + tip(label(s.a) + '\n+' + fmtS(p[0] - runStart) + ': ' + p[1] + ' ' + unit) + '/>';
  }
  const ends = series.map(s => ({ a: s.a, x: x(s.pts.at(-1)[0]) + 6, y: y(s.pts.at(-1)[1]) + 4 })).sort((p, q) => p.y - q.y);
  ends.forEach((e, i) => { if (i && e.y - ends[i - 1].y < 13) e.y = ends[i - 1].y + 13; });
  for (const e of ends) svg += '<text x="' + e.x + '" y="' + e.y + '">' + esc(label(e.a)).slice(0, 18) + '</text>';
  svg += '</svg>';
  section(title, card('<div class="legend">' + series.map(s => '<span>' + swatch(s.a) + esc(label(s.a)) + '</span>').join('') + '</div>' + svg), intro);
}
lineChart('SNAP peers over time', 'Execution peers able to serve state, from the light client\'s Prometheus metrics, sampled every 5 s.', e => e.peers?.snap, 'SNAP peers');
lineChart('Head lag behind the reference', 'Reference <code>eth_blockNumber</code> minus the target\'s authenticated latest block, sampled every 5 s. A light client following optimistic updates normally trails by 0 to 2 blocks.', e => (e.latestBlock > 0 && e.referenceBlock > 0) ? Math.max(0, e.referenceBlock - e.latestBlock) : NaN, 'blocks');
lineChart('Container working set', 'Docker cgroup memory after subtracting inactive file pages.', e => Number.isFinite(e.memBytes) ? Math.round(e.memBytes / 2 ** 20) : NaN, 'MiB');
lineChart('Anonymous memory', 'Cgroup anonymous memory, including managed and native anonymous allocations.', e => Number.isFinite(e.memAnonBytes) ? Math.round(e.memAnonBytes / 2 ** 20) : NaN, 'MiB');
lineChart('File cache', 'File-backed pages charged to the container cgroup.', e => Number.isFinite(e.memFileBytes) ? Math.round(e.memFileBytes / 2 ** 20) : NaN, 'MiB');


(function phaseResources() {
  const phaseNames = { startup: 'Startup probes', active: 'Active scenarios', quiet: 'Quiet idle', passive: 'Passive scenarios' };
  const cell = value => '<td class="num">' + esc(value) + '</td>';
  const rows = arms.flatMap(a => Object.entries(A[a].resources.phases ?? {}).map(([phase, row]) =>
    '<tr><td>' + swatch(a) + esc(label(a)) + '</td><td>' + esc(phaseNames[phase] ?? phase) + '</td>' +
    cell(fmtS(row.fromMs) + ' → ' + fmtS(row.toMs)) + cell(fmtMiB(row.netRxBytes)) + cell(fmtMiB(row.netTxBytes)) +
    cell(fmtMiB(row.observerResponseBytes)) + cell(row.cpuMeanPercent == null ? '–' : row.cpuMeanPercent.toFixed(1) + '%') +
    cell(fmtMiB(row.memPeakBytes)) + cell(fmtMiB(row.memEndBytes)) + cell(fmtMiB(row.memAnonEndBytes)) + cell(fmtMiB(row.memFileEndBytes)) + '</tr>'));
  if (rows.length) section('Container resources by phase', card('<table><thead><tr><th>Target</th><th>Phase</th><th>Since launch</th><th>RX</th><th>TX</th><th>Observer bodies</th><th>Mean CPU</th><th>Peak working set</th><th>End working set</th><th>End anon.</th><th>End file</th></tr></thead><tbody>' + rows.join('') + '</tbody></table>'),
    'Engine snapshots measure all container network interfaces in each window, including RPC and monitoring. Observer bodies are decoded HTTP payloads. Quiet idle pauses benchmark HTTP and WebSocket activity. CPU is relative to one core and memory peaks are sampled.');
})();

// ---- scenario waterfalls
(function waterfalls() {
  const lanes = [...new Set(events.filter(e => e.type === 'scenario').map(e => e.scenario))];
  let html = '';
  for (const lane of lanes) {
    const id = lane.split('@')[0], def = scenarios[id] ?? {};
    const runs = events.filter(e => e.type === 'scenario' && e.scenario === lane);
    html += '<h3>' + esc(def.title ?? id) + (lane.includes('@') ? ' — ' + esc(lane.split('@')[1]) : '') + '</h3><p>' + esc(def.description ?? '') + '</p>';
    const metricsTable = '<table><thead><tr><th>Target</th><th class="num">Wall time</th><th>Metrics</th><th>Notes</th></tr></thead><tbody>' + runs.map(r => {
      const s = A[r.arm]?.scenarios?.[lane] ?? {};
      return '<tr><td style="min-width:170px">' + swatch(r.arm) + esc(label(r.arm)) + '</td><td class="num">' + fmtMs(s.durationMs) + '</td><td class="sub">' + metricList(s.metrics) + '</td><td class="sub" style="min-width:200px">' +
        (s.error ? '<span class="err">' + esc(s.error) + '</span><br>' : '') + (s.notes ?? []).map(esc).join('<br>') + '</td></tr>';
    }).join('') + '</tbody></table>';
    html += card(metricsTable + (def.passive ? latencyScatter(lane, runs) : waterfall(lane, runs)));
  }
  section('Scenarios in detail', html, 'Waterfalls share one time axis per scenario so targets compare directly. Rows are requests in start order; the label is the wallet step that issued it.');
})();

function waterfall(lane, runs) {
  const w = W(), left = 230, right = 70, rowH = 13;
  const per = runs.map(r => ({ r, reqs: events.filter(e => e.type === 'rpc' && e.arm === r.arm && e.scenario === lane).sort((a, b) => a.startMs - b.startMs) }));
  const span = Math.max(1, ...per.map(p => p.r.endMs - p.r.startMs));
  const x = v => left + (v / span) * (w - left - right);
  let out = '';
  for (const { r, reqs } of per) {
    const h = reqs.length * rowH + 30;
    let svg = '<svg width="' + w + '" height="' + h + '" role="img" aria-label="Waterfall for ' + esc(label(r.arm)) + '">';
    svg += '<g class="axis grid">' + axisTicks(span).map(v => '<line x1="' + x(v) + '" x2="' + x(v) + '" y1="0" y2="' + (h - 20) + '"/><text x="' + x(v) + '" y="' + (h - 6) + '" text-anchor="middle">' + fmtMs(v) + '</text>').join('') + '</g>';
    reqs.forEach((e, i) => {
      const y = i * rowH + 2, x0 = x(e.startMs - r.startMs), x1 = Math.max(x0 + 2, x(e.endMs - r.startMs));
      const ref = e.role === 'reference';
      const t = e.method + (ref ? ' (reference)' : '') + '\nstep: ' + e.step + '\nstart +' + fmtMs(e.startMs - r.startMs) + ' · ' + fmtMs(e.durationMs) + (e.params ? '\nparams: ' + e.params : '') + (e.ok ? (e.result ? '\n→ ' + e.result : '') : '\n✕ ' + e.errorCode + ': ' + e.error);
      svg += '<text x="0" y="' + (y + 9) + '" style="font-size:10px">' + (e.ok ? '' : '✕ ') + esc((ref ? 'ref · ' : '') + e.step).slice(0, 38) + '</text>';
      svg += '<rect x="' + x0 + '" y="' + y + '" width="' + (x1 - x0) + '" height="9" rx="2" fill="' + (e.ok ? armColor(r.arm) : 'var(--critical)') + '" opacity="' + (ref ? 0.35 : 0.9) + '" ' + tip(t) + '/>';
      svg += '<text x="' + (x1 + 4) + '" y="' + (y + 8) + '" style="font-size:10px">' + fmtMs(e.durationMs) + '</text>';
    });
    svg += '</svg>';
    out += '<div class="legend" style="margin-top:12px">' + swatch(r.arm) + '<b>' + esc(label(r.arm)) + '</b> · ' + reqs.length + ' requests · ' + fmtMs(r.endMs - r.startMs) + '</div>' + svg;
  }
  return out;
}

function latencyScatter(lane, runs) {
  const w = W(), left = 56, right = 16, h = 240, top = 10, bottom = 28;
  const pts = runs.flatMap(r => events.filter(e => e.type === 'rpc' && e.arm === r.arm && e.scenario === lane && e.role === 'target').map(e => ({ a: r.arm, t: e.startMs - r.startMs, d: e.durationMs, e })));
  if (!pts.length) return '';
  const span = Math.max(...runs.map(r => r.endMs - r.startMs));
  const max = Math.max(...pts.map(p => p.d)) * 1.1 || 1;
  const x = v => left + (v / span) * (w - left - right);
  const y = v => top + (1 - Math.sqrt(v / max)) * (h - top - bottom);
  let svg = '<svg width="' + w + '" height="' + h + '" role="img" aria-label="Request latency over time">';
  svg += '<g class="axis grid">' + [0, max * 0.01, max * 0.1, max * 0.4, max].map(v => Math.round(v)).map(v => '<line x1="' + left + '" x2="' + (w - right) + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text x="' + (left - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + fmtMs(v) + '</text>').join('') +
    axisTicks(span / 1000).map(s => '<text x="' + x(s * 1000) + '" y="' + (h - 8) + '" text-anchor="middle">' + s + ' s</text>').join('') + '</g>';
  for (const p of pts)
    svg += '<circle cx="' + x(p.t) + '" cy="' + y(p.d) + '" r="4" fill="' + (p.e.ok ? armColor(p.a) : 'var(--critical)') + '" stroke="var(--surface)" stroke-width="1" ' +
      tip(label(p.a) + '\n' + p.e.method + ' · ' + p.e.step + '\n+' + fmtS(p.t) + ' · ' + fmtMs(p.d) + (p.e.ok ? '' : '\n✕ ' + p.e.errorCode + ': ' + p.e.error)) + '/>';
  svg += '</svg>';
  return '<div class="legend" style="margin-top:12px">Request latency over the scenario (square-root scale) · ' + runs.map(r => '<span>' + swatch(r.arm) + esc(label(r.arm)) + '</span>').join('') + '</div>' + svg;
}

// ---- latency by method
(function methods() {
  const all = [...new Set(arms.flatMap(a => Object.keys(A[a]?.latencyByMethod ?? {})))].sort();
  let t = '<table><thead><tr><th>Method</th>' + arms.map(a => '<th class="num">' + swatch(a) + esc(label(a)) + '<br><span class="sub">n · p50 · p90 · max · failed</span></th>').join('') + '</tr></thead><tbody>';
  for (const m of all) t += '<tr><td><code>' + esc(m) + '</code></td>' + arms.map(a => {
    const s = A[a]?.latencyByMethod?.[m];
    return '<td class="num' + (s?.failed ? ' bad' : '') + '">' + (s ? s.count + ' · ' + fmtMs(s.p50) + ' · ' + fmtMs(s.p90) + ' · ' + fmtMs(s.max) + ' · ' + s.failed : '–') + '</td>';
  }).join('') + '</tr>';
  section('Latency by method', card(t + '</tbody></table>'), 'Successful requests from all scenarios, excluding the startup probes. Failed requests are counted separately and excluded from the percentiles.');
})();

// ---- errors
(function errors() {
  let html = '';
  for (const a of arms) {
    const errs = A[a]?.errors ?? [];
    html += '<h3>' + swatch(a) + esc(label(a)) + '</h3>' + (errs.length ? '<table><thead><tr><th>Method</th><th>Code</th><th>Message</th><th class="num">Count</th></tr></thead><tbody>' +
      errs.map(e => '<tr><td><code>' + esc(e.method) + '</code></td><td>' + esc(e.code) + '</td><td class="sub">' + esc(e.message) + '</td><td class="num">' + e.count + '</td></tr>').join('') + '</tbody></table>' : '<p>No failed requests.</p>');
  }
  section('Errors', card(html), 'Distinct failures from the measured target, including startup probes that ran before the client was ready.');
})();

// ---- hosted account events
(function hosted() {
  const hs = events.filter(e => e.type === 'hosted');
  if (!hs.length) return;
  const t = '<table><thead><tr><th>Target</th><th class="num">+time</th><th>Account</th><th>Stage</th><th>Current</th><th class="num">Block</th><th class="num">Slots</th><th>Error</th></tr></thead><tbody>' +
    hs.map(e => '<tr><td>' + swatch(e.arm) + esc(label(e.arm)) + '</td><td class="num">' + fmtS(e.startMs - events.find(x => x.type === 'milestone' && x.arm === e.arm && x.name === 'started').startMs) + '</td><td><code>' + esc(e.address) + '</code></td><td>' + esc(e.stage) + '</td><td>' + (e.current ? 'yes' : 'no') + '</td><td class="num">' + esc(e.block ?? '–') + '</td><td class="num">' + esc(e.storageSlots) + '</td><td class="sub err">' + esc(e.error ?? '') + '</td></tr>').join('') + '</tbody></table>';
  section('Hosted account refreshes', card('<details><summary>' + hs.length + ' state changes</summary>' + t + '</details>'), 'State changes of each hosted account snapshot as reported by <code>/status</code> (time since container start).');
})();

// ---- tooltip
const tipEl = document.getElementById('tip');
document.addEventListener('mousemove', ev => {
  const el = ev.target.closest('[data-tip]');
  if (!el) { tipEl.style.display = 'none'; return; }
  tipEl.textContent = tips[Number(el.getAttribute('data-tip'))];
  tipEl.style.display = 'block';
  const r = tipEl.getBoundingClientRect();
  tipEl.style.left = Math.min(window.innerWidth - r.width - 8, ev.clientX + 14) + 'px';
  tipEl.style.top = Math.min(window.innerHeight - r.height - 8, ev.clientY + 14) + 'px';
});
</script>
</body>
</html>
`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: node src/report.mjs results/<run-id>');
  const meta = JSON.parse(readFileSync(`${dir}/run.json`, 'utf8'));
  const summary = JSON.parse(readFileSync(`${dir}/summary.json`, 'utf8'));
  const events = readFileSync(`${dir}/timeline.jsonl`, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  writeReport(dir, meta, summary, events);
  console.log(`${dir}/report.html`);
}
