import { connect, sleep } from './lib.mjs';
import { readFileSync } from 'node:fs';
const ROOT = process.env.LCB_CAPTURE_DIR ?? 'C:/Temp/lcb-browser';
setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 60000).unref();
const { browser } = await connect();
const mark = l => fetch('http://127.0.0.1:8546/__mark', { method: 'POST', body: JSON.stringify({ label: l }) }).catch(() => { });
let p = (await browser.pages()).find(p => p.url().includes('glibobbimjmmfljojamaiafhkpbegmbi/home.html'));
if (!p) { p = await browser.newPage(); }
await mark('open-popup'); p.goto('chrome-extension://glibobbimjmmfljojamaiafhkpbegmbi/home.html#/').catch(() => { });
for (let i = 0; i < 20; i++) { await sleep(500); if (await p.evaluate(() => !!document.querySelector('[data-testid="unlock-password"], [data-testid="eth-overview__primary-currency"]')).catch(() => false)) break; }
const loc = await p.evaluate(() => { const e = document.querySelector('[data-testid="unlock-password"]') ?? document.querySelector('input[type=password]'); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x + 5, y: b.y + 5 }; });
if (loc) {
  await p.mouse.click(loc.x, loc.y); await p.keyboard.type(readFileSync(`${ROOT}/mm-password.txt`, 'utf8').trim()); await mark('unlock'); await p.keyboard.press('Enter');
  for (let i = 0; i < 30; i++) { if (await p.evaluate(() => !!document.querySelector('[data-testid="eth-overview__primary-currency"]'))) break; await sleep(500); }
}
await mark('home-shown');
console.log(loc ? 'unlocked' : 'already unlocked', await p.evaluate(() => document.querySelector('[data-testid="eth-overview__primary-currency"]')?.innerText));
browser.disconnect(); process.exit(0);
