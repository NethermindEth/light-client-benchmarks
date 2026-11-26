# Dapp page load burst

`dapp-burst` models a page that first reads metadata for eight ERC-20s, then requests balances,
allowances and supplies concurrently. The allowance spender comes from the configured Railgun
relay adapter.

| Phase | Requests | Count and scheduling |
| --- | --- | --- |
| Token metadata | `eth_call` for `symbol()` and `decimals()` on each token at `"latest"` | 16 items in one JSON-RPC batch |
| Balances | `eth_call(balanceOf(account), "latest")` for the sender and first two fat EOAs on each token | 24 independent HTTP requests |
| Allowances | `eth_call(allowance(account, spender), "latest")` for the sender and first fat EOA on each token | 16 independent HTTP requests |
| Supplies | `eth_call(totalSupply(), "latest")` on each token | 8 independent HTTP requests |
| Network and block | `eth_chainId()` and `eth_getBlockByNumber("latest", false)` | 2 independent HTTP requests |

The metadata batch finishes before the next phase starts. The other 50 requests are submitted
together. This gives 51 HTTP requests carrying 66 JSON-RPC items. `batchMs` times the metadata
batch, `burstMs` times the concurrent group and `totalMs` covers both. The scenario counts
individual errored batch items alongside failed standalone requests.

Implementation in [`dapp-burst.mjs`](../../../src/scenarios/dapp-burst.mjs).
