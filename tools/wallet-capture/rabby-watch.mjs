// Adds watch-only addresses in Rabby: node rabby-watch.mjs <address>...
import { connect, sleep } from './lib.mjs';

setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 120000).unref();
const { browser } = await connect();
const p = await browser.newPage();
await p.setViewport({ width: 1100, height: 800 });
const clickText = async text => {
  for (let i = 0; i < 15; i++) {
    const r = await p.evaluate(text => { const e = [...document.querySelectorAll('*')].reverse().find(e => e.offsetParent && e.innerText?.trim() === text); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }, text);
    if (r) { await p.mouse.click(r.x, r.y); return true; }
    await sleep(700);
  }
  return false;
};
for (const address of process.argv.slice(2)) {
  p.goto('chrome-extension://nlddmcbpnlicpeimkkeejpjkcjifelpk/index.html#/import/watch-address').catch(() => { });
  await sleep(2500);
  const r = await p.evaluate(() => { const e = [...document.querySelectorAll('input, textarea')].find(e => e.offsetParent && /Address/.test(e.placeholder)); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x + 10, y: b.y + b.height / 2 }; });
  if (!r) { console.log('no input for', address); continue; }
  await p.mouse.click(r.x, r.y);
  await p.keyboard.type(address, { delay: 3 });
  await sleep(4000);
  console.log('input value', await p.evaluate(() => [...document.querySelectorAll('input, textarea')].filter(e => e.offsetParent).map(e => e.value).join('|')), 'viewport', await p.evaluate(() => innerWidth + 'x' + innerHeight));
  console.log(address, 'confirm', await clickText('Confirm'));
  await sleep(2500);
  console.log('  ->', p.url(), (await p.evaluate(() => document.body.innerText.slice(0, 160).replace(/\n/g, ' | '))));
  // After a successful add Rabby shows a success page with a "Done"/"Open Wallet" button; return to the watch page next round.
}
browser.disconnect();
process.exit(0);
