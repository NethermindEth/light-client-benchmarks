# Wallet left open

`metamask-idle` is a passive wallet liveness workload. By default it starts a poll every 12 s
for five minutes. A poll that takes longer finishes before the next begins. Set the duration
with `--idle-ms`.

## Illustrative request flow

The chart shows one tick where the target head changes. A tick at the same head ends after the block number probes.

```mermaid
gantt
    dateFormat YYYY-MM-DD
    axisFormat Step %d
    tickInterval 1day
    todayMarker off
    section Poll
    eth_blockNumber target          :head, 2000-01-01, 1d
    eth_blockNumber reference       :refhead, 2000-01-01, 1d
    section Refresh
    eth_getBlockByNumber            :block, after head refhead, 1d
    eth_getBalance ×2                :balances, after head refhead, 1d
    eth_call Multicall3 sweep       :tokens, after head refhead, 1d
```

## Request details

| Phase | Requests | Count and scheduling |
| --- | --- | --- |
| Poll the head | `eth_blockNumber()` on the target and on the reference when available | 1 per endpoint per tick, in parallel. The reference request has a 5 s timeout. |
| Read the new block | `eth_getBlockByNumber("latest", false)` | 1 on the target when its reported head changes, including the first observed head |
| Refresh native balances | `eth_getBalance(sender, "latest")` and `eth_getBalance(recipient, "latest")` | 2 in the same refresh group |
| Refresh token balances | `eth_call` of Multicall3 `aggregate3` at `"latest"` | 1 RPC with 16 `balanceOf` subcalls for two accounts and eight tokens |

A refresh adds four target RPCs in parallel after the head poll. `tickP50Ms` and
`tickP95Ms` include the head probes and refresh work before the idle wait. `availability`
is the fraction of ticks whose target head probe and any refresh completed without RPC
errors. `staleErrors` counts `-32001` replies in the refresh group. Head lag is reference
height minus target height when both probes return a result.

Implementation in [`metamask-idle.mjs`](../../../src/scenarios/metamask-idle.mjs).
See [the captured wallet profiles](../../real-wallet-profiles.md) for observed MetaMask polling.
