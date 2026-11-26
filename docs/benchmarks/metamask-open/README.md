# Wallet open

`metamask-open` models a wallet popup opening on a custom RPC. It uses the configured sender
and recipient plus the first fat EOA. The token sweep combines three wallet tokens and five
tokens from the fat-account list.

| Phase | Requests | Count and scheduling |
| --- | --- | --- |
| Network detection | `eth_chainId()` and `net_version()` | 2 in parallel |
| Head and fee support | `eth_blockNumber()` and `eth_getBlockByNumber("latest", false)` | 2 in parallel after network detection. The state reads use the returned block number, the latest block’s number as a fallback, then `"latest"` if neither is available. |
| Account balances | `eth_getBalance(address, block)` | 3 in parallel with the remaining portfolio requests |
| Delegation checks | `eth_getCode(address, block)` | 3 code reads at the selected block |
| Token balances | `eth_call({to: multicall3, data: aggregate3(...)}, block)` | 1 RPC with 24 `balanceOf` subcalls |
| Fee suggestions | `eth_feeHistory(0xa, "latest", [10, 20, 30])` and `eth_gasPrice()` | 2 RPCs in the same parallel group |

The scenario sends 13 HTTP requests. `balancesShownMs` marks the completion of the three
balance requests. `portfolioCompleteMs` covers the whole portfolio group. These marks measure
elapsed time from scenario start. The scenario’s `failedRequests` count covers the head and
portfolio results. The timeline also contains the two network detection replies.

## Warm reopen

`metamask-open@reopen` runs the identical sequence later on the same target. The runner keeps
the client running between workloads, so the two lanes can be compared for the effects of
warmer state and a later head.

Implementation in [`metamask-open.mjs`](../../../src/scenarios/metamask-open.mjs).
See [the captured wallet profiles](../../real-wallet-profiles.md) for how this reconstruction differs from MetaMask.
