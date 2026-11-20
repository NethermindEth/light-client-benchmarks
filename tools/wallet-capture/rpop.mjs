// Navigate Rabby popup tab to a route and print text: node rpop.mjs '#/route'
import { connect, sleep } from './lib.mjs';
setTimeout(() => process.exit(2), 40000).unref();
const { browser } = await connect();
const p = await browser.targets().find(t => t.type() === 'page' && t.url().includes('nlddmcbpnlicpeimkkeejpjkcjifelpk/popup.html')).asPage();
p.goto('chrome-extension://nlddmcbpnlicpeimkkeejpjkcjifelpk/popup.html' + process.argv[2]).catch(() => { });
await sleep(Number(process.argv[3] ?? 3500));
console.log(p.url()); console.log(await p.evaluate(() => document.body.innerText.slice(0, 1500).replace(/\n+/g, ' | ')));
browser.disconnect(); process.exit(0);
