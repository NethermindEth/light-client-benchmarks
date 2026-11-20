# Results

Open `report.html` in a run directory for the full timeline, waterfalls and per-request details.

| Run | Targets | Notes |
| --- | --- | --- |
| [20261120-sepolia-real-wallet-replay](20261120-sepolia-real-wallet-replay/report.html) | `nethermind-lc`, `nethermind-lc-hosted`, `publicnode` | Real MetaMask 13.57.0 and Rabby 0.94.17 sessions replayed at recorded timing ([profiles](../docs/real-wallet-profiles.md)). |
| [20261120-sepolia-hosted-vs-baseline-2](20261120-sepolia-hosted-vs-baseline-2/report.html) | `nethermind-lc`, `nethermind-lc-hosted`, `publicnode` | First complete comparison. Two real transfers were sent through the light clients. |
| [20261120-sepolia-hosted-vs-baseline](20261120-sepolia-hosted-vs-baseline/report.html) | same | `nethermind-lc` never served within 20 min (no beacon peer served `LightClientBootstrap` for the checkpoint). The send was refused by a gas cap that was too tight, raised afterwards. |

## Real wallet sessions (run 3)

Replays of [captured MetaMask and Rabby sessions](../docs/real-wallet-profiles.md). The real
load is small: 22 requests over 5 min for MetaMask open + idle, 39 for a send, and 1 for Rabby's
custom-network view. Median latency per request:

| Replay | LC | LC + hosted | PublicNode (remote) |
| --- | ---: | ---: | ---: |
| MetaMask open + 5 min idle (22 req) | p50 144 ms, max 706 ms | p50 20 ms, max 395 ms | p50 68 ms, max 77 ms |
| &nbsp;&nbsp;Multicall3 `getEthBalance` (`eth_call`) | 147 ms | 98 ms | 71 ms |
| &nbsp;&nbsp;`eth_getBlockByNumber` (pinned) | 324 ms | 199 ms | 63 ms |
| MetaMask send flow (39 req, broadcast skipped) | p50 85 ms, max 5.3 s | p50 61 ms, max 5.4 s | p50 69 ms, max 145 ms |
| Rabby custom-network balance (1 req) | 50 ms | 54 ms | 70 ms |

- **Wallet-shaped traffic is fast on the light client.** Apart from one lookup, every request in
  the real sessions answered within ~0.7 s and nothing failed beyond the two requests that also
  failed on the full node in the original capture (`eth_call` without `to`). The heavy synthetic
  scenarios are where it struggles.
- **Hosted personal accounts help here.** With hosting, the 30 s balance poll (Multicall3
  `getEthBalance` through `eth_call`) took 98 ms instead of 147 ms, and the session median was
  20 ms instead of 144 ms.
- **Transactions the light client didn't relay are invisible once older than its scan window.**
  `eth_getTransactionReceipt` and `eth_getTransactionByHash` for the captured MetaMask transaction
  (~300 blocks old at replay time) returned `null` on both light-client arms after a 5.3 s scan;
  PublicNode returned it. MetaMask would keep such a transaction "pending". This hits a user who
  restarts the light client after sending, or who sent through another RPC. Transactions relayed
  by the light client itself were found (run 2).
- Startup varied again: 43 s (hosted) and 379 s (plain).

## Findings so far (Sepolia, light client at `883a284c37`)

Times are from run 2 unless stated. "LC" is the Nethermind light client; "hosted" adds
`--host-accounts` for the wallet's two personal accounts.

### Hosted personal accounts vs plain light client

Hosting the wallet's own accounts made **no measurable difference** to wallet flows. Both
accounts are EOAs, so hosting only covers `eth_getBalance` and `eth_getTransactionCount` for
them, and those already take ~50–300 ms over proofs. The slow parts of every flow are
elsewhere: token reads on large contracts, log scans and head lag. Differences between the two
arms in this run (cold open 12.0 s plain vs 8.1 s hosted; dapp burst 1.7 s vs 3.1 s) track
peer conditions rather than hosting. Run 1 showed hosted balances in 292 ms cold and 25 ms on
reopen. Hosting the wallet's *token contracts* is the comparison that could matter, but those
are fat accounts with large storage.

| | LC | LC + hosted | PublicNode |
| --- | ---: | ---: | ---: |
| First verified balance after start | 74 s | 105 s | – |
| Wallet open: balances shown / portfolio complete | 0.45 s / 12.0 s | 0.85 s / 8.1 s | 0.26 s / 0.35 s |
| Wallet reopen: balances / portfolio | 0.10 s / 1.33 s | 0.20 s / 1.37 s | 0.28 s / 0.38 s |
| Kohaku: Railgun scan / shield ready | 8.0 s / 25.2 s | 7.1 s / 28.7 s | 0.7 s / 1.6 s |
| Portfolio over fat accounts | 14.0 s | 20.2 s | 1.2 s |
| Dapp burst (16-call batch + 50 concurrent) | 1.7 s | 3.1 s | 0.4 s |
| Send: receipt on target / on reference | 41.9 s / 8.6 s | 35.7 s / 2.2 s | – |
| Head lag behind reference, median / max (blocks) | 3 / 8 | 6 / 23 | – |
| `newHeads` received in 180 s (reference: 15) | 5 (p50 delay 34 s) | 0 | 15 (0.8 s) |
| Cross-check mismatches vs reference | 0 of 9 | 0 of 9 | – |

### Weak spots this surfaced

1. **Startup is dominated by finding a beacon peer that serves `LightClientBootstrap`** for the
   checkpoint. Both arms used the same checkpoint; time to serving ranged from 24 s to 198 s,
   and once over 20 min (run 1). The client asks one or two peers per round, with about six
   beacon peers connected.
2. **The authenticated head trails by about 3 slots (~35 s)** and sometimes stalls (23 blocks
   in run 2). It follows the optimistic update stream: logs show rounds with optimistic updates
   "unavailable" or "inapplicable". Downstream, receipts show up 27–33 s after the reference sees
   them, and `newHeads` misses about 70% of blocks and arrives ~34 s after the block timestamp.
   Logs subscriptions missed nothing in the compared window.
3. **Log scans are about 10× slower than a full node**: the 3,600-block Railgun scan takes 7–8 s,
   and an address-less 512-block Transfer filter takes ~10 s. It's correct and complete, and the
   LC *does* serve the ~20k-block-old Privacy Pools range that PublicNode refuses (`4444 pruned
   history`).
4. **Calls into fat contracts are the tail**: `eth_call` p99 is 5.6–7.4 s (Multicall3 over 24
   token balances on cold tries), while `eth_getBalance` p99 is ~300 ms.
5. **The `pending` nonce is refused** (`-32001`). MetaMask's nonce tracker uses the latest block
   number and works; viem/ethers default to `pending` and need a nonce manager.
6. **Correctness held**: all pinned-block cross-checks matched the reference, and both sends
   were included with the expected nonce advance.

### Reference caveats

PublicNode numbers include internet round trips, and its backends disagreed about the head
(`block range extends beyond current head block`). It also refuses address-less `eth_getLogs`
and pruned ranges.
