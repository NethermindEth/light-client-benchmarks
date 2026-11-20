// MetaMask UI send: SepoliaETH 0.0001 from Account 1 to Account 2, marking each step in the recording.
import { execFileSync } from 'node:child_process';
const mark = l => fetch('http://127.0.0.1:8546/__mark', { method: 'POST', body: JSON.stringify({ label: l }) }).catch(() => { });
const ui = (...steps) => execFileSync(process.execPath, ['ui.mjs', ...steps], { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, timeout: 90000 }).split('\n')[0];
await mark('send:open-send'); console.log(ui('eth-overview-send', 'wait:1500'));
await mark('send:pick-asset'); console.log(ui('token-asset-0xaa36a7-SepoliaETH', 'wait:1500'));
await mark('send:recipient+amount'); console.log(ui('type:recipient-address-input:0xb004ADd4372a096d0b57a6821b07B01F5b29BA36', 'wait:1500', 'type:send-amount-input:0.0001', 'wait:1500'));
await mark('send:continue'); console.log(ui('send-continue-button', 'wait:8000'));
await mark('send:confirm'); console.log(ui('confirm-footer-button', 'wait:3000'));
await mark('send:submitted');
