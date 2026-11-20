import { connect, sleep } from './lib.mjs';

setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 30000).unref();
const { browser } = await connect();
const p = await browser.targets().find(t => t.type() === 'page' && t.url().includes('nlddmcbpnlicpeimkkeejpjkcjifelpk/index.html')).asPage();
const r = await p.evaluate(() => { const s = [...document.querySelectorAll('button.ant-switch')].find(e => e.offsetParent); if (!s) return null; const b = s.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, on: s.getAttribute('aria-checked') }; });
if (r?.on === 'true') { await p.mouse.click(r.x, r.y); await sleep(600); }
console.log('usage switch now', await p.evaluate(() => [...document.querySelectorAll('button.ant-switch')].find(e => e.offsetParent)?.getAttribute('aria-checked')));
browser.disconnect();
process.exit(0);
