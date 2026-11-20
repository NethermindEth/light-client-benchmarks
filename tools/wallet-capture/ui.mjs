// Robust MetaMask UI driver: no waitFor* (LavaMoat blocks MutationObserver); polls with evaluate and clicks by coordinates.
import { connect, sleep } from './lib.mjs';
const ROOT = process.env.LCB_CAPTURE_DIR ?? 'C:/Temp/lcb-browser';
setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, Number(process.env.UI_TIMEOUT ?? 50000)).unref();
const { browser } = await connect();
const which = process.env.PANEL ? 'sidepanel.html' : 'glibobbimjmmfljojamaiafhkpbegmbi/home.html';
let p;
if (process.env.PANEL) { const t = browser.targets().find(t => t.url().includes('sidepanel.html')); p = await t.asPage(); }
else {
  const ts = browser.targets().filter(t => t.type() === 'page' && t.url().includes(which));
  for (const t of ts.filter(t => t.url().endsWith('#/unlock')).slice(ts.some(t => !t.url().endsWith('#/unlock')) ? 0 : 1)) await (await t.asPage()).close();
  const t = browser.targets().find(t => t.type() === 'page' && t.url().includes(which));
  p = await t.asPage();
}
if (process.env.GOTO) { p.goto('chrome-extension://glibobbimjmmfljojamaiafhkpbegmbi/home.html' + process.env.GOTO).catch(() => { }); await sleep(3000); }
const locate = (kind, v) => p.evaluate((kind, v) => {
  const e = kind === 'id' ? [...document.querySelectorAll(`[data-testid="${v}"]`)].find(e => e.offsetParent)
    : [...document.querySelectorAll('*')].reverse().find(e => e.offsetParent && e.innerText?.trim() === v);
  if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}, kind, v);
async function find(kind, v) { for (let i = 0; i < 15; i++) { const r = await locate(kind, v); if (r) return r; await sleep(700); } throw new Error(`not found ${kind}:${v}`); }
for (const step of process.argv.slice(2)) {
  const [cmd, ...rest] = step.split(':'); const arg = rest.join(':');
  if (cmd === 'wait') { await sleep(Number(arg)); continue; }
  if (cmd === 'text') { const r = await find('text', arg); await p.mouse.click(r.x, r.y); await sleep(1200); continue; }
  if (cmd === 'type') { const [id, ...val] = rest; const r = await find('id', id); await p.mouse.click(r.x, r.y, { clickCount: 3 }); await p.keyboard.press('Backspace'); await p.keyboard.type(val.join(':'), { delay: 5 }); await sleep(600); continue; }
  if (cmd === 'key') { await p.keyboard.press(arg); await sleep(600); continue; }
  const r = await find('id', step); await p.mouse.click(r.x, r.y); await sleep(1200);
}
await sleep(800);
console.log(p.url());
console.log((await p.$$eval('[data-testid]', els => els.filter(e => e.offsetParent).map(e => e.getAttribute('data-testid') + (e.innerText ? ' :: ' + e.innerText.slice(0, 50).replace(/\n/g, ' ') : '')))).filter(x => !/token-list|token-increase|security-badge|carousel|avatar|money-|bottom-nav/.test(x)).join('\n'));
if (process.env.SHOT) await p.screenshot({ path: `${ROOT}/drive/ui.png` }).catch(e => console.log('shot failed', e.message));
browser.disconnect(); process.exit(0);
