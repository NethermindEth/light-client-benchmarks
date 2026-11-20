// Opens Rabby's popup UI in a tab, unlocks it with the local password and waits for the dashboard.
import { connect, sleep } from './lib.mjs';
import { readFileSync } from 'node:fs';
const ROOT = process.env.LCB_CAPTURE_DIR ?? 'C:/Temp/lcb-browser';

setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 60000).unref();
const mark = l => fetch('http://127.0.0.1:8548/__mark', { method: 'POST', body: JSON.stringify({ label: l }) }).catch(() => { });
const { browser } = await connect();
const p = await browser.newPage();
await mark('open-popup');
p.goto('chrome-extension://nlddmcbpnlicpeimkkeejpjkcjifelpk/popup.html#/').catch(() => { });
let state = null;
for (let i = 0; i < 30 && !state; i++) {
  await sleep(500);
  state = await p.evaluate(() => document.querySelector('input[type=password]') ? 'locked' : /dashboard/.test(location.hash) ? 'open' : null).catch(() => null);
}
if (state === 'locked') {
  const r = await p.evaluate(() => { const b = document.querySelector('input[type=password]').getBoundingClientRect(); return { x: b.x + 10, y: b.y + b.height / 2 }; });
  await p.mouse.click(r.x, r.y);
  await p.keyboard.type(readFileSync(`${ROOT}/mm-password.txt`, 'utf8').trim());
  await mark('unlock');
  await p.keyboard.press('Enter');
  for (let i = 0; i < 30; i++) { await sleep(500); if (await p.evaluate(() => /dashboard/.test(location.hash)).catch(() => false)) break; }
}
await mark('home-shown');
console.log(state, p.url());
browser.disconnect();
process.exit(0);
