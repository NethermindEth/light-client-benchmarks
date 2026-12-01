# Real wallet RPC profiles vs the assumed scenarios

The first scenario set (`metamask-*`, `portfolio-fat`, `dapp-burst`, `history-lookups`,
`realtime-heads`) was written from assumptions about wallet behaviour. Only `kohaku-railgun`
came from a recording. This page compares those assumptions with captures of real extension
builds driven through their UIs, recorded at the RPC with
[`tools/record-proxy.mjs`](../tools/record-proxy.mjs). The extensions' other HTTP traffic was
logged over CDP.

Captures (Sepolia, 2026-11-20, Chrome for Testing 158, default settings with telemetry opted out):

| Capture | Wallet and setup | What happened |
| --- | --- | --- |
| [`metamask-13.57.0/01-locked-background`](../recordings/metamask-13.57.0/01-locked-background) | MetaMask 13.57.0, Kohaku seed (2 accounts), Sepolia RPC set to the proxy | Browser start, wallet **locked**, 12 min |
| [`metamask-13.57.0/02-open-idle`](../recordings/metamask-13.57.0/02-open-idle) | same | Cold browser start, unlock, wallet UI open 5 min, UI closed (unlocked) 5 min |
| [`metamask-13.57.0/03-send`](../recordings/metamask-13.57.0/03-send) | same | Unlock, send 0.0001 SepoliaETH to Account 2 through the UI, confirm, UI open 2.5 min. Real transaction [`0x44025b88…613b`](https://sepolia.etherscan.io/tx/0x44025b889f6c5d7871c1ef894d88109e0ee2b5381c5752d58e35b1933506613b) |
| [`rabby-0.94.17/01-open-idle`](../recordings/rabby-0.94.17/01-open-idle) | Rabby 0.94.17, Kohaku seed + 3 fat EOAs as watch-only, Sepolia added as a custom network on the proxy | Cold start, unlock, dashboard open 5 min, closed 5 min |
| [`rabby-0.94.17/02-custom-network-view`](../recordings/rabby-0.94.17/02-custom-network-view) | same | Unlock, Send page, token selector's "Custom Network" tab, 2 min |

## MetaMask: assumed vs real

| | Assumed (`metamask-*` scenarios) | Real (13.57.0) |
| --- | --- | --- |
| Wallet open | 13 requests: `eth_chainId`, `net_version`, `eth_blockNumber`, `eth_getBlockByNumber(latest)`, 3× `eth_getBalance`, 3× `eth_getCode`, a 24-call Multicall3 token sweep, `eth_feeHistory`, `eth_gasPrice` | **3 requests**: `eth_blockNumber`, then `eth_getBlockByNumber(<that number>)` and Multicall3 `aggregate3([getEthBalance(account)])` pinned to it. No chain detection (cached), no `eth_getBalance`, no `eth_getCode`, no token sweep (no tokens held), no fee calls |
| Native balance | `eth_getBalance(addr, "latest")` | `eth_call` to Multicall3 `getEthBalance(addr)` at an explicit block number. Only the selected account is refreshed |
| Block selectors | Mostly `"latest"` | **Always explicit numbers** from MetaMask's block tracker: every state read, including the send flow, is pinned to a number, sometimes ~20 s old |
| UI open, idle | `eth_blockNumber` every 12 s; on each new block, latest block + 2 balances + token sweep | **Every 30 s**: `eth_blockNumber` + one Multicall3 `getEthBalance`. No block fetch, no per-block refresh |
| UI closed, unlocked | Not modelled (assumed similar to idle) | **No RPC requests at all** in 5 min |
| Locked | Not modelled | One `net_version` at browser start, then nothing for 12 min |
| Send: preparation | Nonce at the latest block number, recipient `eth_getCode`, `eth_estimateGas`, `eth_getBlockByNumber`, `eth_maxPriorityFeePerGas`, `eth_feeHistory`, plus a `pending` nonce probe | Recipient probed **as a token contract** (`supportsInterface` ×2 for ERC-721/1155, `symbol`, `decimals`, `balanceOf`); `eth_getCode` for sender and recipient; `eth_getBlockByNumber`; `eth_estimateGas` (no block parameter); `eth_getBalance` at a pinned number; nonce via `eth_getTransactionCount(<number>)`. **No fee RPCs**: fees come from `gas.api.cx.metamask.io`, and the transaction is also submitted to `tx-sentinel-ethereum-sepolia.api.cx.metamask.io` for simulation. No `pending` tag anywhere |
| Send: odd requests | – | `eth_call({"data": symbol()})` with **no `to`** (twice), which fails with `StackUnderflow` on a full node; and `eth_call` with empty data to the recipient |
| Send: confirmation | Receipt polling every 1 s | `eth_getTransactionReceipt` + `eth_getTransactionByHash` every ~3 s, then `eth_getBlockByHash` once included, then back to the 30 s balance poll |
| Volume | ~300 requests per run | ~4.5 requests/min with the UI open, 0 closed. A send adds ~20 requests over ~25 s |

## Rabby: what it actually sends

Rabby's balances, history, tokens and gas come from Rabby/DeBank APIs (`api.rabby.io`,
`static.debank.com`). Its custom-network RPC was used only:

- when the network was added: `eth_chainId`, `eth_getBlockByNumber("latest")`;
- when the token selector's **Custom Network** tab was opened: one `eth_getBalance(address, "latest")`.

The dashboard open for 5 min sent **zero** custom-RPC requests, including while showing watched
fat accounts. For a light client behind Rabby the load is close to nothing, and a sent
transaction is the main path still worth benchmarking (not captured yet).

## Non-RPC traffic: what bypasses the RPC

The RPC is a small part of what a wallet talks to. In capture `02-open-idle` MetaMask made 21
RPC requests and ~130 other HTTP requests. These went to Infura endpoints for Bitcoin, Tron,
Stellar, Solana and Monad (its default multichain accounts, polled every ~30 s), MetaMask APIs
(tokens, prices, user storage, notifications, subscriptions, client config, perps), Hyperliquid
and Contentful (carousel). During the send, gas suggestions and transaction simulation went to
MetaMask APIs, not the RPC. Rabby is similar with its own and DeBank's APIs. A light client
secures what the wallet reads over RPC; it does not see or verify any of this.

## What changes for the benchmark

1. **Wallet RPC load is light and bursty.** The heavy synthetic scenarios (`portfolio-fat`,
   `dapp-burst`, 3,600-block log scans) model dapps, portfolio trackers and privacy wallets
   (Kohaku), not MetaMask or Rabby. They stay, but are labelled as such.
2. **Pinned block numbers are the norm.** MetaMask's block tracker polls the same RPC, so its
   pins never run ahead of the light client's head. But they lag: in the send flow, reads were
   pinned to a number ~20 s (1–2 blocks) old. Those are historical-state reads, served from the
   32-ancestor window, and they need SNAP peers that still hold that state root.
3. **Multicall3 `getEthBalance` replaces `eth_getBalance`.** Balance refreshes run the EVM
   (`eth_call`), so hosting personal accounts only helps if the EVM's account reads use the
   hosted snapshot. The replay results show whether they do.
4. **Odd shapes must work:** `eth_call` without `to`, `eth_call` with empty data to an EOA, and
   `eth_estimateGas` without a block. Their results must match a full node, errors included.
5. **The 30 s poll means caches go cold between polls.** Every poll reads a new block, so
   per-block verified caches don't help; hosted state does.

The [`replay`](../src/scenarios/replay.mjs) scenario replays these captures against any target
at the recorded timing, remapping pinned numbers to the live head (`--replay
label=recordings/...`, lane `replay@label`). See the [replay guide](benchmarks/replay/README.md)
for the capture choices and request details.
