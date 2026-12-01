import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RpcClient } from '../src/rpc.mjs';

function fakeRpc(t, respond) {
  const events = [], requestSizes = [], responseSizes = [];
  const fetch = globalThis.fetch;
  globalThis.fetch = async (_url, request) => {
    requestSizes.push(Buffer.byteLength(request.body));
    const [status, reply] = respond(JSON.parse(request.body));
    const body = JSON.stringify(reply);
    responseSizes.push(Buffer.byteLength(body));
    return new Response(body, { status });
  };
  t.after(() => { globalThis.fetch = fetch; });
  const client = new RpcClient({
    arm: 'example', url: 'http://127.0.0.1', timeline: { write(e) { events.push(e); } },
  });
  return { client, events, requestSizes, responseSizes };
}

test('single RPC records application bytes, timing and valid Unicode result', async t => {
  const { client, events, requestSizes, responseSizes } = fakeRpc(t,
    request => [200, { jsonrpc: '2.0', id: request.id, result: '⟶' }]);
  const result = await client.call('web3_clientVersion', ['é'], { allowError: true });
  assert.equal(result.result, '⟶');
  assert.equal(result.startMs, events[0].startMs);
  assert.equal(result.endMs, events[0].endMs);
  assert.equal(events[0].ok, true);
  assert.equal(events[0].requestBytes, requestSizes[0]);
  assert.equal(events[0].bytes, responseSizes[0]);
});

test('raw transaction parameters are omitted from the timeline', async t => {
  const signed = '0x02deadbeef';
  const hash = '0x' + 'ab'.repeat(32);
  const { client, events } = fakeRpc(t, request => {
    assert.deepEqual(request.params, [signed]);
    return [200, { jsonrpc: '2.0', id: request.id, result: hash }];
  });
  assert.equal(await client.call('eth_sendRawTransaction', [signed]), hash);
  assert.equal(events[0].params, undefined);
  assert.equal(events[0].result, hash);
});

test('single RPC rejects unsuccessful HTTP and indeterminate JSON-RPC responses', async t => {
  const replies = [
    request => [500, { jsonrpc: '2.0', id: request.id, result: '0x0' }],
    request => [200, { jsonrpc: '2.0', id: request.id + 1, result: '0x0' }],
    request => [200, { jsonrpc: '2.0', id: request.id }],
  ];
  const { client, events } = fakeRpc(t, request => replies.shift()(request));
  for (const expected of ['http_500', 'protocol', 'protocol']) {
    const result = await client.call('eth_getBalance', [], { allowError: true });
    assert.equal(result.result, undefined);
    assert.equal(result.error.code, expected);
    assert.equal(events.at(-1).ok, false);
  }
});

test('batch timings count item failures for mixed, invalid and HTTP-error replies', async t => {
  const replies = [
    requests => [200, [
      { jsonrpc: '2.0', id: requests[1].id, error: { code: -32001, message: 'not ready' } },
      { jsonrpc: '2.0', id: requests[0].id, result: '0x0' },
    ]],
    requests => [200, [{ jsonrpc: '2.0', id: requests[0].id }]],
    () => [413, { jsonrpc: '2.0', id: null, error: { code: -32005, message: 'batch too large' } }],
  ];
  const { client, events } = fakeRpc(t, requests => replies.shift()(requests));
  const batch = [['eth_getBalance', []], ['eth_getBalance', []]];
  const first = await client.batch(batch);
  assert.equal(first[0].result, '0x0');
  assert.equal(first[1].error.code, -32001);
  const second = await client.batch(batch);
  assert.deepEqual(second.map(item => item.error.code), ['protocol', 'missing']);
  const third = await client.batch(batch);
  assert.deepEqual(third.map(item => item.error.code), [-32005, -32005]);
  assert.deepEqual(events.map(({ ok, items, failedItems, httpStatus }) => [ok, items, failedItems, httpStatus]),
    [[false, 2, 1, 200], [false, 2, 2, 200], [false, 2, 2, 413]]);
});
