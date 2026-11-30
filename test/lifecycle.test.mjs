import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitUntilServing } from '../src/lifecycle.mjs';
import { now } from '../src/rpc.mjs';

test('startup rejects malformed results and times the successful balance probe', async () => {
  const attempts = [];
  const milestones = {};
  const account = '0x' + 'a'.repeat(40);
  const responses = [null, '0x', '0x00', '0x0'];
  const requests = [];
  const monitor = {
    milestone(name, detail, atMs) { milestones[name] = { detail, atMs }; },
  };
  const client = {
    async call(method, params, options) {
      attempts.push({ method, params, options });
      const startMs = now();
      const endMs = now();
      requests.push({ startMs, endMs });
      return { result: responses.shift(), startMs, endMs };
    },
  };

  assert.equal(await waitUntilServing(client, monitor, account, { timeoutMs: 30_000, pollMs: 0 }), true);
  assert.equal(attempts.length, 4);
  for (const attempt of attempts) {
    assert.equal(attempt.method, 'eth_getBalance');
    assert.deepEqual(attempt.params, [account, 'latest']);
    assert.equal(attempt.options.allowError, true);
    assert(attempt.options.timeoutMs <= 30_000);
  }
  assert.equal(milestones.first_balance_request.atMs, requests.at(-1).startMs);
  assert.equal(milestones.first_balance.atMs, requests.at(-1).endMs);
  assert.equal(milestones.first_balance.detail.balance, '0x0');
  assert.equal(milestones.first_balance.detail.attempts, 4);
  assert.equal(milestones.first_verified_balance, undefined);
});

test('an exhausted startup budget starts no RPC', async () => {
  const fake = { call() { assert.fail('unexpected request'); } };
  assert.equal(await waitUntilServing(fake, null, '', { timeoutMs: 0 }), false);
});
