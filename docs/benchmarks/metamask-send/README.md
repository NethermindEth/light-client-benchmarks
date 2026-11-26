# ETH transfer preparation and confirmation

`metamask-send` reconstructs an ETH send flow. The default run prepares a transfer from
`wallet.sender` to `wallet.recipient`. Broadcasting is enabled separately by `--broadcast`,
requires `LCB_SENDER_KEY` for the configured testnet sender and must be allowed by the target.

## Illustrative request flow

A default run ends after the pending nonce probe. The second part shows a run with broadcasting enabled and an observed receipt.

```mermaid
gantt
    dateFormat YYYY-MM-DD
    axisFormat Step %d
    tickInterval 1day
    todayMarker off
    section Select
    eth_chainId                           :chain, 2000-01-01, 1d
    eth_getBalance                        :balance, 2000-01-01, 1d
    eth_blockNumber                       :head, 2000-01-01, 1d
    section Prepare
    eth_getTransactionCount at block      :nonce, after chain balance head, 1d
    eth_getCode recipient                 :code, after chain balance head, 1d
    eth_estimateGas                       :gas, after chain balance head, 1d
    eth_getBlockByNumber                  :block, after chain balance head, 1d
    eth_maxPriorityFeePerGas              :tip, after chain balance head, 1d
    eth_feeHistory                        :fees, after chain balance head, 1d
    eth_getTransactionCount pending       :pending, after nonce code gas block tip fees, 1d
    section Broadcast
    eth_sendRawTransaction                :send, after pending, 1d
    section Confirm
    eth_getTransactionReceipt target     :target, after send, 1d
    eth_getTransactionReceipt reference  :reference, after send, 1d
    eth_getTransactionCount after receipt :included, after target reference, 1d
```

## Request details

| Phase | Requests | Count and scheduling |
| --- | --- | --- |
| Select chain and head | `eth_chainId()`, `eth_getBalance(sender, "latest")` and `eth_blockNumber()` | 3 in parallel |
| Prepare transfer | `eth_getTransactionCount(sender, block)`, `eth_getCode(recipient, block)`, `eth_estimateGas({from, to, value})`, `eth_getBlockByNumber("latest", false)`, `eth_maxPriorityFeePerGas()` and `eth_feeHistory(0x5, "latest", [10, 50, 90])` | 6 in parallel. Nonce and code use the selected block number, with `"latest"` as fallback. |
| Pending nonce probe | `eth_getTransactionCount(sender, "pending")` | 1 after preparation. Optional signing uses the nonce from the selected block. |
| Broadcast | `eth_sendRawTransaction(signedTx)` | 1 request, only when enabled and after the sender, chain, value, gas and fee checks |
| Confirm | `eth_getTransactionReceipt(hash)` on the target and on the reference when available | Each side polls independently, waiting 1 s after an attempt with no receipt. The default timeout is 180 s after submission. |
| Check the new nonce | `eth_getTransactionCount(sender, "latest")` | 1 after the target observes a receipt |

`preparedMs` measures the completion of the first 10 requests from scenario start.
`receiptOnTargetMs` and `receiptOnReferenceMs` measure time from submission to each side’s
first receipt. An accepted send supplies the hash for the later history workload. Default
preparation runs finish before signing.

Implementation in [`metamask-send.mjs`](../../../src/scenarios/metamask-send.mjs).
See [the captured wallet profiles](../../real-wallet-profiles.md) for differences from a real extension send.
