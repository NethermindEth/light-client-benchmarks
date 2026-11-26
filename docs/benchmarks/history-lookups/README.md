# Activity and history lookups

`history-lookups` models an activity tab or explorer reading recent transactions and balances.
It uses the preceding scenario’s submitted hash when available. Otherwise it selects the first
transaction from an older block.

| Phase | Requests | Count and scheduling |
| --- | --- | --- |
| Select the head | `eth_blockNumber()` | 1. The scenario ends early if it cannot select `H`. |
| Fetch an older block | `eth_getBlockByNumber(H - 64, true)` | 1, requesting full transactions |
| Read transaction details | `eth_getTransactionByHash(hash)` and `eth_getTransactionReceipt(hash)` | 2 in parallel if a hash was selected |
| Read block receipts and count | `eth_getBlockReceipts(H - 64)` and `eth_getBlockTransactionCountByNumber(H - 10)` | 2 in the final parallel group |
| Read historical balances | `eth_getBalance(sender, H - 8)`, `eth_getBalance(sender, H - 30)` and `eth_getBalance(sender, "finalized")` | 3 in the same final group |

The scenario sends 9 requests when it has a hash, or 7 when it has a head and no hash.
`totalMs` includes block and hash selection. `failedRequests` counts RPC errors. A successful
lookup that returns `null` is recorded as a result in the timeline.

Implementation in [`history-lookups.mjs`](../../../src/scenarios/history-lookups.mjs).
