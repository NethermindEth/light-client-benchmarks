import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseTransaction } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import scenario from '../src/scenarios/metamask-send.mjs';

test('only an opted-in target receives a bounded Sepolia transaction', async t => {
  const savedKey = process.env.LCB_SENDER_KEY;
  t.after(() => {
    if (savedKey === undefined) delete process.env.LCB_SENDER_KEY;
    else process.env.LCB_SENDER_KEY = savedKey;
  });
  const key = generatePrivateKey();
  process.env.LCB_SENDER_KEY = key;
  const cfg = JSON.parse(readFileSync(new URL('../config/sepolia.json', import.meta.url), 'utf8'));
  cfg.wallet.sender = privateKeyToAccount(key).address;

  const hash = '0x' + 'ab'.repeat(32);
  const replies = {
    eth_chainId: '0xaa36a7', eth_getBalance: '0x1000000000000000', eth_blockNumber: '0x10',
    eth_getTransactionCount: '0x1', eth_getCode: '0x', eth_estimateGas: '0x5208',
    eth_getBlockByNumber: { baseFeePerGas: '0x1' }, eth_maxPriorityFeePerGas: '0x1',
    eth_feeHistory: {}, eth_sendRawTransaction: hash,
    eth_getTransactionReceipt: { blockNumber: '0x11', status: '0x1' },
  };
  const sent = [];
  const client = {
    async call(method, params) {
      if (method === 'eth_sendRawTransaction') sent.push(params[0]);
      if (method === 'eth_getTransactionCount' && sent.length) return { result: '0x2' };
      return { result: replies[method] };
    },
  };
  const ctx = { client, cfg, options: { broadcast: true }, state: {} };

  for (const target of [{}, { send: false }]) {
    assert.equal((await scenario.run({ ...ctx, target })).metrics.broadcast, false);
  }
  assert.equal((await scenario.run({ ...ctx, target: { send: true }, options: {} })).metrics.broadcast, false);
  assert.equal(sent.length, 0);

  const result = await scenario.run({ ...ctx, target: { send: true } });
  assert.equal(result.metrics.txHash, hash);
  assert.equal(result.metrics.nonceAfter, 2);
  assert.equal(sent.length, 1);
  const transaction = parseTransaction(sent[0]);
  assert.equal(transaction.chainId, 11155111);
  assert.equal(transaction.to.toLowerCase(), cfg.wallet.recipient.toLowerCase());
  assert.equal(transaction.value, BigInt(cfg.wallet.sendValueWei));
});
