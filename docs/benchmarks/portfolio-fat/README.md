# Portfolio over fat accounts

`portfolio-fat` models a portfolio over the first four busy EOAs and first eight ERC-20s in
the fat-account list. It exercises individual state reads, a combined token sweep, history,
proof retrieval and a reference comparison.

| Phase | Requests | Count and scheduling |
| --- | --- | --- |
| Accounts | `eth_getBalance`, `eth_getTransactionCount` and `eth_getCode` for each EOA at `"latest"` | 12 in parallel |
| Individual token reads | `eth_call(balanceOf(address), "latest")` for every account and token pair | 32, with at most 4 in flight |
| Combined token reads | `eth_call` of Multicall3 `aggregate3` at `"latest"` | 1 RPC for the same 32 reads |
| Select history ranges | `eth_blockNumber()` | 1 request to select `H` |
| Transfer history | `eth_getLogs` for incoming Transfers to the second EOA over `H - 511` through `H`, then Transfers from the first token contract over `H - 127` through `H` | 2 sequential requests if a head is available |
| Proofs | `eth_getProof(firstToken, ["0x0", "0x1", "0x2"], "latest")` then `eth_getProof(sender, [], "latest")` | 2 sequential requests |
| Pinned comparison | Four balances, four nonces and one Multicall3 `eth_call` at `H - 2` | 9 pairs if both a head and reference are available. The target and reference run in parallel within each pair. Pairs run sequentially. |

There are 50 target requests through the proof phase when a head is available. The pinned
comparison adds 9 target and 9 reference requests. It compares numeric balances and nonces
and decoded Multicall3 results. `crossChecked` counts pairs whose two RPCs completed without
errors. `crossCheckMismatches` counts disagreements among those pairs. Check both counts
when reading figures such as 9/9 pinned reads matched.

`individualBalancesMs` and `multicallMs` mark the end of their phases from scenario start.
Subtract `accountsMs` from `individualBalancesMs` for the individual read phase duration
and subtract `individualBalancesMs` from `multicallMs` for the combined read duration.

Implementation in [`portfolio-fat.mjs`](../../../src/scenarios/portfolio-fat.mjs).
