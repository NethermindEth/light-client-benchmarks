// One capture session: recording proxy + Chrome for Testing with MetaMask + CDP network log, with phase marks.
// Usage: node session.mjs <recording-dir> <phase-plan>   plan: comma list of  bg:<sec> | unlock | ui:<sec> | closeui | send | wait:<sec>
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import { mkdirSync } from 'node:fs';
import { startRecordingProxy } from '../record-proxy.mjs';
import { connect, sleep } from './lib.mjs';
const ROOT = process.env.LCB_CAPTURE_DIR ?? 'C:/Temp/lcb-browser';
const [out, plan] = process.argv.slice(2);
const steps = plan.split(',');
const W = process.env.WALLET === 'rabby'
  ? { profile: `${ROOT}/profile-rabby`, ext: `${ROOT}/rabby-0.94.17`, port: 8548, cdp: '9334', unlock: 'rabby-unlock.mjs', page: 'nlddmcbpnlicpeimkkeejpjkcjifelpk/' }
  : { profile: `${ROOT}/profile-mm`, ext: `${ROOT}/metamask-13.57.0`, port: 8546, cdp: '9333', unlock: 'unlock.mjs', page: '/home.html' };
process.env.CDP_PORT = W.cdp;
mkdirSync(out, { recursive: true });
const proxy = await startRecordingProxy({ out, upstream: 'https://ethereum-sepolia-rpc.publicnode.com', port: W.port,
  allowSend: steps.some(step => step.split(':')[0] === 'send') });
const chrome = spawn(`${ROOT}/cft/chrome/win64-158.0.8127.36/chrome-win64/chrome.exe`, [
  `--user-data-dir=${W.profile}`, `--remote-debugging-port=${W.cdp}`,
  `--load-extension=${W.ext}`, `--disable-extensions-except=${W.ext}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
proxy.mark('browser-start');
await sleep(3000);
const netlog = spawn(process.execPath, ['netlog.mjs', `${out}/http.jsonl`], { stdio: 'ignore' });
const log = m => console.log(new Date().toISOString().slice(11, 19), m);
// Async on purpose: the recording proxy runs in this process and must keep serving while helpers run.
const run = async (script, ...a) => { try { log((await execFileAsync(process.execPath, [script, ...a], { encoding: 'utf8', timeout: 180000, env: { ...process.env, MSYS_NO_PATHCONV: '1' } })).stdout.trim()); } catch (e) { log(`${script} failed: ${e.stdout ?? ''} ${e.message}`); } };
for (const step of steps) {
  const [cmd, arg] = step.split(':');
  log(`phase ${step}`);
  proxy.mark(`phase:${step}`);
  if (cmd === 'bg' || cmd === 'ui' || cmd === 'wait') await sleep(Number(arg) * 1000);
  else if (cmd === 'unlock') await run(W.unlock);
  else if (cmd === 'closeui') { const { browser } = await connect(); for (const t of browser.targets()) if (t.type() === 'page' && t.url().includes(W.page)) await (await t.asPage()).close(); browser.disconnect(); }
  else if (cmd === 'send') await run('send.mjs');
  else if (cmd === 'rabby-custom') await run('rabby-custom.mjs');
}
proxy.mark('session-end');
netlog.kill();
try { const { browser } = await connect(); await browser.close(); } catch { chrome.kill(); }
await sleep(2000);
await proxy.close();
log('done');
process.exit(0);
