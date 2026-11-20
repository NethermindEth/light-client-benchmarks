import { connect, mmPage, shot, testids, sleep } from './lib.mjs';
const { browser, extId } = await connect();
const p = await mmPage(browser, extId);
for (const sel of process.argv.slice(2)) {
  if (sel.startsWith('wait:')) { await sleep(Number(sel.slice(5))); continue; }
  if (sel.startsWith('text:')) {
    const t = sel.slice(5);
    const h = await p.waitForFunction(t => [...document.querySelectorAll('button, a, [role=button], label, span, p, div')].reverse().find(e => e.offsetParent && e.innerText?.trim() === t), { timeout: 15000 }, t);
    await h.asElement().click(); await sleep(800); continue;
  }
  if (sel.startsWith('type:')) { const [, id, ...v] = sel.split(':'); await p.waitForSelector(`[data-testid="${id}"]`, { visible: true, timeout: 15000 }); await p.type(`[data-testid="${id}"]`, v.join(':'), { delay: 5 }); continue; }
  await p.waitForSelector(`[data-testid="${sel}"]`, { visible: true, timeout: 15000 });
  await p.click(`[data-testid="${sel}"]`);
  await sleep(1000);
}
await sleep(1500);
console.log(p.url()); console.log((await testids(p)).join('\n'));
await shot(p, 'step');
browser.disconnect();
