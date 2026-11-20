import { encodeFunctionData, decodeFunctionResult, pad } from 'viem';

export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export const hex = n => '0x' + BigInt(n).toString(16);
export const topicFor = address => pad(address.toLowerCase(), { size: 32 });
export const sleep = ms => new Promise(r => setTimeout(r, ms));

const erc20Abi = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ name: 'o', type: 'address' }, { name: 's', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'symbol', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'totalSupply', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
];

const multicallAbi = [{
  type: 'function', name: 'aggregate3', stateMutability: 'payable',
  inputs: [{ name: 'calls', type: 'tuple[]', components: [{ name: 'target', type: 'address' }, { name: 'allowFailure', type: 'bool' }, { name: 'callData', type: 'bytes' }] }],
  outputs: [{ name: 'returnData', type: 'tuple[]', components: [{ name: 'success', type: 'bool' }, { name: 'returnData', type: 'bytes' }] }],
}];

export const erc20Call = (functionName, args = []) => encodeFunctionData({ abi: erc20Abi, functionName, args });

/** Encodes a Multicall3 aggregate3 call, as wallets do for token balances. */
export function multicall(calls) {
  return encodeFunctionData({
    abi: multicallAbi, functionName: 'aggregate3',
    args: [calls.map(c => ({ target: c.to, allowFailure: true, callData: c.data }))],
  });
}

export const decodeMulticall = data => decodeFunctionResult({ abi: multicallAbi, functionName: 'aggregate3', data });

/** Runs async jobs with bounded concurrency, preserving result order. */
export async function pool(items, concurrency, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }));
  return results;
}

/** Calls without throwing, returning `{ result }` or `{ error }`: wallets keep rendering when one request fails. */
export const soft = (client, method, params, opts = {}) => client.call(method, params, { ...opts, allowError: true });

export function percentile(xs, p) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] * 10) / 10;
}

/** Creates millisecond marks relative to the scenario start. */
export function marker() {
  const t0 = performance.now();
  const marks = {};
  return { marks, mark: name => { marks[name] = Math.round(performance.now() - t0); } };
}
