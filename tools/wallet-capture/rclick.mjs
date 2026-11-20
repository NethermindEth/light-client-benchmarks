// Rabby normal-tab driver: node rclick.mjs "text:Label" "fill:placeholderRegex:value" "wait:ms"
import { connect, sleep } from './lib.mjs';
setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 90000).unref();
const { browser } = await connect();
let p = null;
for (const t of browser.targets()) if (t.type() === 'page' && t.url().includes('nlddmcbpnlicpeimkkeejpjkcjifelpk/' + (process.env.RPAGE ?? 'index.html'))) { const x = await t.asPage(); if (await x.evaluate(() => innerWidth > 400)) { p = x; break; } }
for (const step of process.argv.slice(2)) {
  const [cmd, a, ...rest] = step.split(':');
  if (cmd === 'wait') { await sleep(Number(a)); continue; }
  if (cmd === 'first') {
    const label = [a, ...rest].join(':');
    const r = await p.evaluate(t => { const e = [...document.querySelectorAll('*')].find(e => e.offsetParent && e.children.length === 0 && e.innerText?.trim() === t); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }, label);
    if (!r) throw new Error('no text ' + label);
    await p.mouse.click(r.x, r.y); await sleep(1500); continue;
  }
  if (cmd === 'text') {
    const label = [a, ...rest].join(':'); let r = null;
    for (let i = 0; i < 15 && !r; i++) { r = await p.evaluate(t => { const e = [...document.querySelectorAll('*')].reverse().find(e => e.offsetParent && e.innerText?.trim() === t); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }, label); if (!r) await sleep(700); }
    if (!r) throw new Error('no text ' + label);
    await p.mouse.click(r.x, r.y); await sleep(1200); continue;
  }
  if (cmd === 'fillid') {
    const value = rest.join(':');
    const ok = await p.evaluate(id => { const e = document.getElementById(id); if (!e) return false; e.focus(); e.select?.(); return document.activeElement === e; }, a);
    if (!ok) throw new Error('no input #' + a);
    await p.keyboard.press('Backspace'); await p.keyboard.type(value, { delay: 3 }); await sleep(800); continue;
  }
  if (cmd === 'fill') {
    const re = a, value = rest.join(':');
    const r = await p.evaluate(re => { const e = [...document.querySelectorAll('input, textarea')].find(e => e.offsetParent && new RegExp(re, 'i').test((e.placeholder || '') + ' ' + (e.id || '') + ' ' + (e.name || ''))); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x + 10, y: b.y + b.height / 2 }; }, re);
    if (!r) throw new Error('no input ' + re);
    await p.mouse.click(r.x, r.y, { clickCount: 3 }); await p.keyboard.press('Backspace'); await p.keyboard.type(value, { delay: 3 }); await sleep(800); continue;
  }
}
await sleep(800);
console.log(p.url());
console.log(await p.evaluate(() => document.body.innerText.slice(0, 1000).replace(/\n+/g, ' | ')));
console.log('INPUTS', JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('input, textarea')].filter(e => e.offsetParent).map(e => ({ ph: e.placeholder, id: e.id, name: e.name, v: e.value })))));
browser.disconnect(); process.exit(0);
