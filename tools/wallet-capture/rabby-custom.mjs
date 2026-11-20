// Rabby: open Send, pick the token selector's "Custom Network" tab (where custom-RPC balances load).
import { execFileSync } from 'node:child_process';
const mark = l => fetch('http://127.0.0.1:8548/__mark', { method: 'POST', body: JSON.stringify({ label: l }) }).catch(() => { });
const env = { ...process.env, MSYS_NO_PATHCONV: '1', RPAGE: 'popup.html' };
await mark('rabby:open-send');
console.log(execFileSync(process.execPath, ['rpop.mjs', '#/send-token'], { encoding: 'utf8', env }).split('\n')[0]);
await mark('rabby:custom-network-tab');
console.log(execFileSync(process.execPath, ['rclick.mjs', 'text:ETH', 'wait:1500', 'text:Custom Network', 'wait:3000'], { encoding: 'utf8', env }).split('\n')[0]);
