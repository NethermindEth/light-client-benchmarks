// Finds "fat" accounts from recent chain activity, for the portfolio scenario:
// - EOAs with the most recent transactions (power-user and bot wallets, high nonces),
// - ERC-20 contracts emitting the most Transfer events (popular tokens, deep storage tries),
// - contracts receiving the most calls.
// Usage: node tools/find-fat-accounts.mjs --blocks 300 --out config/sepolia-fat-accounts.json

import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    rpc: { type: 'string', default: 'https://ethereum-sepolia-rpc.publicnode.com' },
    // Some public endpoints refuse address-less eth_getLogs.
    'logs-rpc': { type: 'string', default: 'https://rpc.sepolia.ethpandaops.io' },
    blocks: { type: 'string', default: '300' },
    top: { type: 'string', default: '8' },
    out: { type: 'string' },
  },
});

const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
let id = 0;
async function rpc(method, params = [], url = args.rpc) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      });
      const body = await res.json();
      if (body.error) throw new Error(`${method}: ${body.error.message}`);
      return body.result;
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
    }
  }
}

const hex = n => '0x' + n.toString(16);
const head = Number(await rpc('eth_blockNumber'));
const span = Number(args.blocks);
const top = Number(args.top);
const senders = new Map();
const callees = new Map();
const bump = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);

for (let n = head - span + 1; n <= head; n += 10) {
  const blocks = await Promise.all(
    Array.from({ length: Math.min(10, head - n + 1) }, (_, i) => rpc('eth_getBlockByNumber', [hex(n + i), true])));
  for (const b of blocks)
    for (const tx of b.transactions) {
      bump(senders, tx.from.toLowerCase());
      if (tx.to) bump(callees, tx.to.toLowerCase());
    }
}

const emitters = new Map();
for (let from = head - span + 1; from <= head; from += 100) {
  const logs = await rpc('eth_getLogs',
    [{ fromBlock: hex(from), toBlock: hex(Math.min(head, from + 99)), topics: [TRANSFER] }], args['logs-rpc']);
  for (const l of logs)
    if (l.topics.length === 3) bump(emitters, l.address.toLowerCase());
}

const sorted = m => [...m.entries()].sort((a, b) => b[1] - a[1]);
const at = hex(head);

const fatEoas = [];
for (const [address, txs] of sorted(senders)) {
  if (fatEoas.length >= top) break;
  const code = await rpc('eth_getCode', [address, at]);
  // EIP-7702 delegated EOAs expose 0xef0100 || delegate and are still wallets.
  if (code !== '0x' && !code.startsWith('0xef0100')) continue;
  const nonce = Number(await rpc('eth_getTransactionCount', [address, at]));
  const balance = BigInt(await rpc('eth_getBalance', [address, at]));
  fatEoas.push({ address, recentTxs: txs, nonce, balanceWei: balance.toString(), delegated: code !== '0x' });
}

const decodeString = s => {
  try {
    if (!s || s === '0x') return null;
    const bytes = Buffer.from(s.slice(2), 'hex');
    if (bytes.length === 32) return bytes.toString('utf8').replace(/\0+$/, '');
    const len = Number(BigInt('0x' + bytes.subarray(32, 64).toString('hex')));
    return bytes.subarray(64, 64 + len).toString('utf8');
  } catch { return null; }
};
const erc20 = [];
for (const [address, transfers] of sorted(emitters)) {
  if (erc20.length >= top) break;
  let symbol = null, decimals = null;
  try { symbol = decodeString(await rpc('eth_call', [{ to: address, data: '0x95d89b41' }, at])); } catch { }
  try { decimals = Number(await rpc('eth_call', [{ to: address, data: '0x313ce567' }, at])); } catch { }
  // ERC-721 also emits three-topic Transfer events but has no decimals().
  if (decimals === null || Number.isNaN(decimals)) continue;
  erc20.push({ address, symbol, decimals, recentTransfers: transfers });
}

const hotContracts = [];
for (const [address, calls] of sorted(callees)) {
  if (hotContracts.length >= top) break;
  if ((await rpc('eth_getCode', [address, at])) !== '0x') hotContracts.push({ address, recentCalls: calls });
}

const json = JSON.stringify({
  generatedUtc: new Date().toISOString(),
  rpc: new URL(args.rpc).host,
  headBlock: head,
  scannedBlocks: span,
  fatEoas,
  erc20,
  hotContracts,
}, null, 2);
if (args.out) writeFileSync(args.out, json + '\n');
console.log(json);
