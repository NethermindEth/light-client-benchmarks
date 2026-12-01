import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startRecordingProxy } from '../tools/record-proxy.mjs';

test('wallet captures omit signed parameters in single and batched sends', async t => {
  const out = await mkdtemp(join(tmpdir(), 'lcb-proxy-'));
  const recording = join(out, 'rpc.jsonl');
  t.after(async () => {
    await rm(recording, { force: true });
    await rmdir(out);
  });

  const hash = '0x' + 'ab'.repeat(32);
  const forwarded = [];
  const upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    forwarded.push(request);
    const reply = item => ({
      jsonrpc: '2.0', id: item.id, result: item.method === 'eth_sendRawTransaction' ? hash : '0x1',
    });
    res.end(JSON.stringify(Array.isArray(request) ? request.map(reply) : reply(request)));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => upstream.close(resolve)));

  const send = { jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: ['0x02deadbeef'] };
  const read = { jsonrpc: '2.0', id: 2, method: 'eth_getBalance', params: ['0x' + 'ab'.repeat(20), 'latest'] };
  const requests = [send, [send, read]];
  const proxy = await startRecordingProxy({
    out, port: 0, allowSend: true, upstream: `http://127.0.0.1:${upstream.address().port}`,
  });
  try {
    for (const body of requests) {
      const response = await fetch(proxy.url, { method: 'POST', body: JSON.stringify(body) });
      assert.equal(response.status, 200);
      await response.text();
    }
    const malformed = await fetch(proxy.url, { method: 'POST', body: 'invalid JSON' });
    assert.equal(malformed.status, 400);
    await malformed.text();
  } finally {
    await proxy.close();
  }

  assert.deepEqual(forwarded, requests);
  const [single, batch, malformed] = (await readFile(recording, 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line));
  assert.equal(single.request.params, undefined);
  assert.equal(single.response.result, hash);
  assert.equal(batch.request[0].params, undefined);
  assert.deepEqual(batch.request[1], read);
  assert.equal(batch.response[0].result, hash);
  assert.equal(malformed.parseError, true);
  assert.equal(malformed.raw, undefined);
});
