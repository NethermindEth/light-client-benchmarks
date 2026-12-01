// Recording JSON-RPC proxy for capturing what real wallets send. Point a wallet's RPC URL at it;
// every request (single or batch) is forwarded to the upstream and written to a JSONL recording
// with timing, the caller's Origin and the full response. POST /__mark {"label"} adds a phase
// marker, so a driver can delimit wallet phases (open, idle, send).
// Usage: node tools/record-proxy.mjs --out recordings/<name> [--upstream URL] [--port 8546] [--allow-send]

import http from 'node:http';
import { mkdirSync, createWriteStream } from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const SEND_METHODS = new Set(['eth_sendRawTransaction', 'eth_sendTransaction']);

export function startRecordingProxy({ out, upstream, port = 8546, allowSend = false, log = () => { } }) {
  mkdirSync(out, { recursive: true });
  const stream = createWriteStream(`${out}/rpc.jsonl`, { flags: 'a' });
  const t0 = Date.now();
  let seq = 0;
  const write = e => stream.write(JSON.stringify(e) + '\n');

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    res.setHeader('access-control-allow-origin', origin ?? '*');
    res.setHeader('access-control-allow-headers', req.headers['access-control-request-headers'] ?? 'content-type');
    res.setHeader('access-control-allow-methods', 'POST, GET, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }

    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');

    if (req.url === '/__mark') {
      const { label, detail } = JSON.parse(raw || '{}');
      write({ type: 'mark', label, detail, atMs: Date.now(), sinceStartMs: Date.now() - t0 });
      log(`mark ${label}`);
      res.writeHead(204).end();
      return;
    }
    if (req.method !== 'POST') {
      write({ type: 'non-rpc', method: req.method, url: req.url, origin, atMs: Date.now() });
      res.writeHead(404).end();
      return;
    }

    const startMs = Date.now();
    const id = ++seq;
    let body;
    try { body = JSON.parse(raw); } catch {
      write({ type: 'rpc', seq: id, startMs, origin, parseError: true });
      res.writeHead(400).end();
      return;
    }
    const batch = Array.isArray(body);
    const items = batch ? body : [body];
    const blocked = !allowSend && items.some(i => SEND_METHODS.has(i.method));
    let status, text;
    if (blocked) {
      status = 200;
      const reply = items.map(i => ({ jsonrpc: '2.0', id: i.id, error: { code: -32000, message: 'blocked by recording proxy (pass --allow-send)' } }));
      text = JSON.stringify(batch ? reply : reply[0]);
    } else {
      try {
        const up = await fetch(upstream, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw, signal: AbortSignal.timeout(90_000) });
        status = up.status;
        text = await up.text();
      } catch (e) {
        status = 502;
        text = JSON.stringify({ jsonrpc: '2.0', id: items[0]?.id ?? null, error: { code: -32603, message: `upstream: ${e.message}` } });
      }
    }
    const endMs = Date.now();
    let response;
    try { response = JSON.parse(text); } catch { response = text.slice(0, 2000); }
    const recorded = items.map(item =>
      item.method === 'eth_sendRawTransaction' ? { ...item, params: undefined } : item);
    write({
      type: 'rpc', seq: id, startMs, endMs, durationMs: endMs - startMs, sinceStartMs: startMs - t0,
      origin, userAgent: req.headers['user-agent'], batch, request: batch ? recorded : recorded[0], status, response, blocked,
    });
    log(`${id} ${items.map(i => i.method).join(',')} ${endMs - startMs}ms${blocked ? ' BLOCKED' : ''}`);
    res.writeHead(status, { 'content-type': 'application/json' }).end(text);
  });

  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}`,
    mark: (label, detail) => write({ type: 'mark', label, detail, atMs: Date.now(), sinceStartMs: Date.now() - t0 }),
    close: () => new Promise(r => server.close(() => stream.end(r))),
  })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values: a } = parseArgs({
    options: {
      out: { type: 'string' },
      upstream: { type: 'string', default: 'https://ethereum-sepolia-rpc.publicnode.com' },
      port: { type: 'string', default: '8546' },
      'allow-send': { type: 'boolean', default: false },
    },
  });
  if (!a.out) throw new Error('--out is required');
  const p = await startRecordingProxy({ out: a.out, upstream: a.upstream, port: Number(a.port), allowSend: a['allow-send'], log: m => console.log(new Date().toISOString().slice(11, 23), m) });
  console.log(`recording ${p.url} -> ${a.upstream} into ${a.out}/rpc.jsonl`);
}
