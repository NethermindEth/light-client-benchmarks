import { connect, sleep } from './lib.mjs';
import { readFileSync } from 'node:fs';

const text = readFileSync(process.env.LCB_SEED_FILE, 'utf8');
const line = text.split('\n').find(l => l.includes('Seed phrase (BIP-39, 12 words)'));
const srp = line.split('`')[1];
const { browser } = await connect();
const p = await browser.targets().find(t => t.type() === 'page' && t.url().includes('nlddmcbpnlicpeimkkeejpjkcjifelpk/index.html')).asPage();
const words = srp.trim().split(/\s+/);
const vis = [];
for (const i of await p.$$('input')) if (await i.evaluate(e => !!e.offsetParent && e.type !== 'checkbox')) vis.push(i);
console.log('inputs', vis.length);
for (let k = 0; k < Math.min(12, vis.length); k++) { await vis[k].click(); await p.keyboard.type(words[k], { delay: 5 }); }
await sleep(800);
console.log(await p.evaluate(() => [...document.querySelectorAll('input')].filter(e => e.offsetParent).map(e => e.value ? 'filled' : 'empty').join(',')));
browser.disconnect();
process.exit(0);
