import { connect, sleep } from './lib.mjs';
import { readFileSync } from 'node:fs';
const ROOT = process.env.LCB_CAPTURE_DIR ?? 'C:/Temp/lcb-browser';

setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 40000).unref();
const pw = readFileSync(`${ROOT}/mm-password.txt`, 'utf8').trim();
const { browser } = await connect();
const p = await browser.targets().find(t => t.type() === 'page' && t.url().includes('nlddmcbpnlicpeimkkeejpjkcjifelpk/index.html')).asPage();
const rects = await p.evaluate(() => [...document.querySelectorAll('input[type=password]')].filter(e => e.offsetParent).map(e => { const b = e.getBoundingClientRect(); return { x: b.x + 10, y: b.y + b.height / 2 }; }));
for (const r of rects) { await p.mouse.click(r.x, r.y); await p.keyboard.type(pw, { delay: 5 }); }
// Describe the usage-data control next to "Help improve Rabby".
const ctl = await p.evaluate(() => {
  const label = [...document.querySelectorAll('*')].find(e => e.children.length === 0 && e.innerText?.trim() === 'Help improve Rabby');
  let box = label;
  for (let i = 0; i < 5 && box; i++) box = box.parentElement;
  const cands = box ? [...box.querySelectorAll('*')].filter(e => /check|switch|toggle/i.test(e.className?.toString() ?? '') || e.getAttribute('role') === 'checkbox') : [];
  return cands.map(e => ({ tag: e.tagName, cls: e.className?.toString().slice(0, 80), aria: e.getAttribute('aria-checked') }));
});
console.log('filled', rects.length, 'usage control', JSON.stringify(ctl));
await sleep(500);
browser.disconnect();
process.exit(0);
