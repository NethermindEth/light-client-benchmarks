// Summarizes a wallet recording made by record-proxy.mjs (+ optional http.jsonl from the CDP network
// log): per phase, which JSON-RPC methods were sent, how often, with which block selectors, what
// Multicall3 batches contained, and which non-RPC hosts the wallet contacted.
// Usage: node tools/analyze-recording.mjs recordings/<wallet>/<capture> [--json]

import { readFileSync, existsSync } from 'node:fs';
import { decodeFunctionData } from 'viem';

const dir = process.argv[2];
const asJson = process.argv.includes('--json');
const lines = f => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const rpc = lines(`${dir}/rpc.jsonl`);
const http = lines(`${dir}/http.jsonl`);

const multicall3Abi = [
  { type: 'function', name: 'aggregate3', inputs: [{ name: 'calls', type: 'tuple[]', components: [{ name: 'target', type: 'address' }, { name: 'allowFailure', type: 'bool' }, { name: 'callData', type: 'bytes' }] }], outputs: [] },
  { type: 'function', name: 'getEthBalance', inputs: [{ name: 'addr', type: 'address' }], outputs: [] },
];
const SELECTORS = {
  '0x70a08231': 'balanceOf(address)', '0x4d2301cc': 'getEthBalance(address)', '0x313ce567': 'decimals()', '0x95d89b41': 'symbol()',
  '0x06fdde03': 'name()', '0xdd62ed3e': 'allowance(address,address)', '0x18160ddd': 'totalSupply()', '0x0f28c97d': 'getCurrentBlockTimestamp()',
  '0x42cbb15c': 'getBlockNumber()', '0x3408e470': 'getChainId()', '0x01ffc9a7': 'supportsInterface(bytes4)',
};

function describeCall(call) {
  const data = call?.data ?? call?.input ?? '';
  const sel = data.slice(0, 10);
  if (sel === '0x82ad56cb') {
    try {
      const { args } = decodeFunctionData({ abi: multicall3Abi, data });
      const inner = args[0].map(c => (c.target.toLowerCase() === call.to?.toLowerCase() ? 'self.' : `${c.target.slice(0, 8)}….`) + (SELECTORS[c.callData.slice(0, 10)] ?? c.callData.slice(0, 10)));
      const counts = {};
      for (const i of inner) counts[i] = (counts[i] ?? 0) + 1;
      return `Multicall3.aggregate3[${args[0].length}] ` + Object.entries(counts).map(([k, v]) => `${v}× ${k}`).join(', ');
    } catch { return 'Multicall3.aggregate3 (undecodable)'; }
  }
  return `${call?.to?.slice(0, 10)}….${SELECTORS[sel] ?? sel}`;
}

function selectorOf(method, params) {
  const idx = { eth_getBalance: 1, eth_getTransactionCount: 1, eth_getCode: 1, eth_call: 1, eth_getStorageAt: 2, eth_getBlockByNumber: 0, eth_estimateGas: 1, eth_getProof: 2, eth_feeHistory: 1 }[method];
  if (idx === undefined) return null;
  const v = params?.[idx];
  if (v === undefined) return 'omitted';
  if (typeof v === 'string') return v.startsWith('0x') ? 'number' : v;
  return typeof v === 'object' ? 'object' : String(v);
}

const marks = rpc.filter(e => e.type === 'mark');
const phaseAt = t => { let p = 'start'; for (const m of marks) if (m.atMs <= t && m.label.startsWith('phase:')) p = m.label.slice(6); return p; };
const phases = new Map();
for (const e of rpc.filter(e => e.type === 'rpc')) {
  const items = Array.isArray(e.request) ? e.request : [e.request];
  const ph = phaseAt(e.startMs);
  if (!phases.has(ph)) phases.set(ph, { requests: 0, httpRequests: 0, batches: 0, methods: {}, selectors: {}, calls: {}, durations: [], first: e.startMs, last: e.startMs, timeline: [] });
  const P = phases.get(ph);
  P.httpRequests++;
  if (e.batch) P.batches++;
  P.last = e.startMs;
  P.durations.push(e.durationMs);
  for (const it of items) {
    P.requests++;
    P.methods[it.method] = (P.methods[it.method] ?? 0) + 1;
    const s = selectorOf(it.method, it.params);
    if (s) P.selectors[`${it.method}@${s}`] = (P.selectors[`${it.method}@${s}`] ?? 0) + 1;
    if (it.method === 'eth_call' || it.method === 'eth_estimateGas') {
      const d = describeCall(it.params?.[0]);
      P.calls[d] = (P.calls[d] ?? 0) + 1;
    }
    P.timeline.push({ t: Math.round((e.startMs - (marks[0]?.atMs ?? rpc.find(x => x.type === 'rpc').startMs)) / 100) / 10, method: it.method, ms: e.durationMs });
  }
}

const hosts = {};
for (const h of http) {
  const k = `${h.host}`;
  hosts[k] ??= { count: 0, paths: {} };
  hosts[k].count++;
  const p = h.path.replace(/0x[0-9a-fA-F]{40}/g, '<address>').replace(/\/\d+(?=\/|$)/g, '/<n>');
  hosts[k].paths[p] = (hosts[k].paths[p] ?? 0) + 1;
}

const summary = {
  capture: dir,
  marks: marks.map(m => ({ label: m.label, atSec: Math.round((m.atMs - marks[0].atMs) / 1000) })),
  phases: Object.fromEntries([...phases.entries()].map(([k, P]) => {
    const span = (P.last - P.first) / 1000;
    return [k, {
      jsonRpcRequests: P.requests, httpRequests: P.httpRequests, batches: P.batches, spanSec: Math.round(span),
      ratePerMin: span > 0 ? Math.round((P.requests / span) * 60 * 10) / 10 : null,
      methods: P.methods, blockSelectors: P.selectors, calls: P.calls,
      timeline: P.timeline.length <= 40 ? P.timeline : undefined,
    }];
  })),
  nonRpcHosts: Object.fromEntries(Object.entries(hosts).sort((a, b) => b[1].count - a[1].count)),
};

if (asJson) console.log(JSON.stringify(summary, null, 2));
else {
  console.log(`# ${dir}`);
  console.log('marks:', summary.marks.map(m => `${m.label}@${m.atSec}s`).join('  '));
  for (const [k, P] of Object.entries(summary.phases)) {
    console.log(`\n## phase ${k}: ${P.jsonRpcRequests} JSON-RPC requests in ${P.httpRequests} HTTP (${P.batches} batches) over ${P.spanSec}s (${P.ratePerMin}/min)`);
    console.log('  methods:', JSON.stringify(P.methods));
    console.log('  selectors:', JSON.stringify(P.blockSelectors));
    for (const [c, n] of Object.entries(P.calls)) console.log(`  call ${n}× ${c}`);
    if (P.timeline) console.log('  sequence:', P.timeline.map(x => `${x.t}s ${x.method}`).join(' → '));
  }
  console.log('\n## non-RPC hosts');
  for (const [h, v] of Object.entries(summary.nonRpcHosts)) console.log(`  ${v.count}× ${h}  ${Object.entries(v.paths).slice(0, 4).map(([p, n]) => `${n}× ${p}`).join(', ')}`);
}
