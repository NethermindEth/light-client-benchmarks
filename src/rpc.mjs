// Instrumented JSON-RPC client. Every request, batch and subscription notification is written
// to the run's timeline with wall-clock start/end, outcome and a truncated result summary.

import { createWriteStream } from 'node:fs';

export const now = () => performance.timeOrigin + performance.now();

export class Timeline {
  constructor(path) {
    this.stream = createWriteStream(path, { flags: 'a' });
    this.events = [];
  }

  write(event) {
    this.events.push(event);
    this.stream.write(JSON.stringify(event) + '\n');
  }

  close() {
    return new Promise(resolve => this.stream.end(resolve));
  }
}

export class RpcError extends Error {
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

const validReply = (reply, id) => reply?.jsonrpc === '2.0' && reply.id === id &&
  (reply.error && Number.isInteger(reply.error.code) && typeof reply.error.message === 'string' && !Object.hasOwn(reply, 'result') ||
    !Object.hasOwn(reply, 'error') && Object.hasOwn(reply, 'result'));

const truncate = (value, max) => {
  if (value === undefined) return undefined;
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  return s.length > max ? s.slice(0, max) + `…(${s.length})` : s;
};

function finish(event) {
  event.durationMs = Math.round((event.endMs - event.startMs) * 10) / 10;
  return event;
}

export class RpcClient {
  /**
   * @param {object} o
   * @param {string} o.arm Target id the requests are attributed to.
   * @param {string} o.url HTTP JSON-RPC endpoint.
   * @param {string} [o.wsUrl] WebSocket endpoint for subscriptions.
   * @param {Timeline} o.timeline
   * @param {string} [o.role] 'target' (measured) or 'reference' (ground truth and comparison).
   */
  constructor({ arm, url, wsUrl, timeline, role = 'target', timeoutMs = 95_000 }) {
    Object.assign(this, { arm, url, wsUrl, timeline, role, timeoutMs });
    this.scenario = 'lifecycle';
    this.counter = { id: 1 };
  }

  /** Returns a view that attributes requests to a scenario lane. */
  withScenario(scenario) {
    return Object.assign(new RpcClient(this), { scenario, counter: this.counter });
  }

  async #post(body, timeoutMs, event) {
    const request = JSON.stringify(body);
    event.requestBytes = Buffer.byteLength(request);
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: request,
      signal: AbortSignal.timeout(timeoutMs ?? this.timeoutMs),
    });
    event.httpStatus = res.status;
    const response = Buffer.from(await res.arrayBuffer());
    event.bytes = response.length;
    const text = response.toString('utf8');
    let json;
    try { json = JSON.parse(text); } catch {
      throw new RpcError(res.ok ? 'protocol' : 'http_' + res.status, 'HTTP ' + res.status + ': ' + truncate(text, 200));
    }
    if (!res.ok) throw new RpcError(json?.error?.code ?? "http_" + res.status, json?.error?.message ?? "HTTP " + res.status);
    return json;
  }

  #event(method, params, step, transport, note) {
    return {
      type: 'rpc', arm: this.arm, role: this.role, scenario: this.scenario, step: step ?? method,
      method, params: method === 'eth_sendRawTransaction' ? undefined : truncate(params, 400),
      startMs: now(), transport, note,
    };
  }

  /**
   * Sends one request and records it. Throws RpcError for JSON-RPC and transport errors unless
   * `allowError` is set, in which case it returns `{ result }` or `{ error }`.
   */
  async call(method, params = [], { step, timeoutMs, allowError = false, note } = {}) {
    const event = this.#event(method, params, step, 'http', note);
    let err, result;
    try {
      const id = this.counter.id++;
      const json = await this.#post({ jsonrpc: '2.0', id, method, params }, timeoutMs, event);
      if (!validReply(json, id)) throw new RpcError('protocol', 'Invalid JSON-RPC response');
      if (json.error) {
        Object.assign(event, { ok: false, errorCode: json.error.code, error: truncate(json.error.message, 300) });
        err = new RpcError(json.error.code, json.error.message, json.error.data);
      } else {
        Object.assign(event, { ok: true, result: truncate(json.result, 160) });
        result = json.result;
      }
    } catch (e) {
      const code = e?.name === 'TimeoutError' ? 'timeout' : (e instanceof RpcError ? e.code : 'transport');
      Object.assign(event, { ok: false, errorCode: code, error: truncate(e.message, 300) });
      err = new RpcError(code, e.message);
    }
    event.endMs = now();
    this.timeline.write(finish(event));
    if (allowError) {
      const timing = { startMs: event.startMs, endMs: event.endMs };
      return err ? { error: err, ...timing } : { result, ...timing };
    }
    if (err) throw err;
    return result;
  }

  /** Sends a JSON-RPC batch as one HTTP request and records it as one timeline entry. */
  async batch(requests, { step = 'batch', timeoutMs } = {}) {
    const body = requests.map(([method, params]) => ({ jsonrpc: '2.0', id: this.counter.id++, method, params }));
    const event = this.#event(`batch[${requests.length}]`, requests.map(r => r[0]), step, 'http-batch');
    let out;
    event.items = requests.length;
    try {
      const json = await this.#post(body, timeoutMs, event);
      if (!Array.isArray(json)) throw new RpcError(json?.error?.code ?? 'protocol', json?.error?.message ?? 'Invalid JSON-RPC batch response');
      const byId = new Map(json.map(item => [item?.id, item]));
      if (byId.size !== json.length) throw new RpcError('protocol', 'Duplicate JSON-RPC batch response ID');
      out = body.map(request => {
        const item = byId.get(request.id);
        if (!item) return { error: { code: 'missing', message: 'no batch item' } };
        return validReply(item, request.id) ? item : { error: { code: 'protocol', message: 'Invalid JSON-RPC batch item' } };
      });
      const errors = out.filter(i => i.error);
      Object.assign(event, {
        ok: errors.length === 0, failedItems: errors.length,
        errorCode: errors[0]?.error?.code, error: truncate(errors[0]?.error?.message, 300),
      });
    } catch (e) {
      const code = e?.name === 'TimeoutError' ? 'timeout' : (e instanceof RpcError ? e.code : 'transport');
      Object.assign(event, { ok: false, errorCode: code, error: truncate(e.message, 300) });
      event.failedItems = requests.length;
      out = body.map(() => ({ error: { code, message: e.message } }));
    }
    event.endMs = now();
    this.timeline.write(finish(event));
    return out;
  }

  /**
   * Opens a WebSocket subscription; `onNotification(result, arrivalMs)` runs for each message, and
   * each notification is recorded. Returns a function that closes the socket.
   */
  async subscribe(params, onNotification, { step = 'eth_subscribe' } = {}) {
    const event = this.#event('eth_subscribe', params, step, 'ws');
    if (!this.wsUrl) {
      Object.assign(event, { endMs: now(), ok: false, errorCode: 'unsupported', error: 'no WebSocket endpoint' });
      this.timeline.write(finish(event));
      throw new RpcError('unsupported', 'no WebSocket endpoint');
    }
    const ws = new WebSocket(this.wsUrl);
    let subscription;
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new RpcError('timeout', 'subscribe timed out')), 30_000);
        ws.addEventListener('error', e => { clearTimeout(timer); reject(new RpcError('transport', e.message ?? 'WebSocket error')); });
        ws.addEventListener('close', e => { clearTimeout(timer); reject(new RpcError('closed', `WebSocket closed ${e.code}`)); });
        ws.addEventListener('open', () => ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_subscribe', params })));
        ws.addEventListener('message', m => {
          const msg = JSON.parse(m.data);
          if (msg.id === 1) {
            clearTimeout(timer);
            if (msg.error) reject(new RpcError(msg.error.code, msg.error.message));
            else { subscription = msg.result; resolve(); }
            return;
          }
          if (msg.method === 'eth_subscription' && msg.params?.subscription === subscription) {
            const arrivalMs = now();
            const r = msg.params.result;
            this.timeline.write({
              type: 'notification', arm: this.arm, role: this.role, scenario: this.scenario, step,
              startMs: arrivalMs, endMs: arrivalMs, durationMs: 0, ok: true,
              result: truncate(r?.number ?? (r?.transactionHash ? `${r.blockNumber}:${r.logIndex}` : r), 120),
            });
            onNotification(r, arrivalMs);
          }
        });
      });
      Object.assign(event, { endMs: now(), ok: true, result: subscription });
      this.timeline.write(finish(event));
    } catch (e) {
      Object.assign(event, { endMs: now(), ok: false, errorCode: e.code, error: e.message });
      this.timeline.write(finish(event));
      try { ws.close(); } catch { }
      throw e;
    }
    return () => { try { ws.close(); } catch { } };
  }
}
