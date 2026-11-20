// Logs every HTTP(S) request made by MetaMask's service worker, offscreen document and UI pages (host, path, method, status).
import { connect, sleep } from './lib.mjs';
import { appendFileSync } from 'node:fs';
const out = process.argv[2];
const { browser } = await connect();
const seen = new Set();
async function attach(t) {
  if (seen.has(t) || !t.url().startsWith('chrome-extension://')) return;
  seen.add(t);
  try {
    const s = await t.createCDPSession();
    await s.send('Network.enable');
    const reqs = new Map();
    s.on('Network.requestWillBeSent', e => {
      const u = new URL(e.request.url);
      if (u.protocol === 'chrome-extension:' || u.protocol === 'data:') return;
      reqs.set(e.requestId, { atMs: Date.now(), target: t.type() + ':' + new URL(t.url()).pathname, method: e.request.method, host: u.host, path: u.pathname });
    });
    s.on('Network.responseReceived', e => { const r = reqs.get(e.requestId); if (r) r.status = e.response.status; });
    s.on('Network.loadingFinished', e => { const r = reqs.get(e.requestId); if (r) { r.endMs = Date.now(); appendFileSync(out, JSON.stringify(r) + '\n'); reqs.delete(e.requestId); } });
    s.on('Network.loadingFailed', e => { const r = reqs.get(e.requestId); if (r) { r.endMs = Date.now(); r.failed = e.errorText; appendFileSync(out, JSON.stringify(r) + '\n'); reqs.delete(e.requestId); } });
  } catch (e) { console.log('attach failed', t.url(), e.message); }
}
browser.on('targetcreated', attach);
browser.on('targetchanged', attach);
for (;;) { for (const t of browser.targets()) await attach(t); await sleep(1000); }
