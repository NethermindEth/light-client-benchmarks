// Lists the non-RPC providers a wallet contacted across its captures (http.jsonl from the CDP
// network log), grouped by host with normalized paths, methods, statuses and the capture phases.
// Usage: node tools/list-providers.mjs recordings/<wallet> [--json]
import { readdirSync, readFileSync, existsSync } from 'node:fs';

const root = process.argv[2];
const norm = p => p
  .replace(/\/v3\/[0-9a-f]{32}/g, '/v3/<infura-key>')
  .replace(/0x[0-9a-fA-F]{40}/g, '<address>')
  .replace(/\b[0-9a-f]{64}\b/g, '<hash>')
  .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, '<uuid>')
  .replace(/\bT[1-9A-HJ-NP-Za-km-z]{33}\b/g, '<tron-address>')
  .replace(/\bG[A-Z2-7]{55}\b/g, '<stellar-address>')
  .replace(/\/[A-Za-z0-9]{20,}(?=\/|$)/g, '/<id>')
  .replace(/\/\d+(?=\/|$)/g, '/<n>');
const hosts = {};
for (const capture of readdirSync(root)) {
  const file = `${root}/${capture}/http.jsonl`;
  if (!existsSync(file)) continue;
  const rpc = readFileSync(`${root}/${capture}/rpc.jsonl`, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const marks = rpc.filter(e => e.type === 'mark' && e.label.startsWith('phase:'));
  const phase = t => { let p = 'start'; for (const m of marks) if (m.atMs <= t) p = m.label.slice(6).split(':')[0]; return p; };
  for (const l of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const e = JSON.parse(l);
    if (/^127\.0\.0\.1:/.test(e.host) || !e.host) continue;
    const h = hosts[e.host] ??= { requests: 0, paths: {}, phases: {}, captures: {}, statuses: {} };
    h.requests++;
    const key = `${e.method} ${norm(e.path)}`;
    h.paths[key] = (h.paths[key] ?? 0) + 1;
    h.phases[phase(e.atMs)] = (h.phases[phase(e.atMs)] ?? 0) + 1;
    h.captures[capture] = (h.captures[capture] ?? 0) + 1;
    const st = e.failed ? `failed:${e.failed}` : String(e.status ?? '?');
    h.statuses[st] = (h.statuses[st] ?? 0) + 1;
  }
}
const sorted = Object.entries(hosts).sort((a, b) => b[1].requests - a[1].requests);
if (process.argv.includes('--json')) console.log(JSON.stringify(Object.fromEntries(sorted), null, 2));
else for (const [h, v] of sorted) {
  console.log(`${h}  ${v.requests} req  phases ${JSON.stringify(v.phases)}  status ${JSON.stringify(v.statuses)}`);
  for (const [p, n] of Object.entries(v.paths).sort((a, b) => b[1] - a[1])) console.log(`    ${n}× ${p}`);
}
