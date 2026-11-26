# Recorded wallet session replay

`replay@label` runs a captured wallet RPC session. Supply the capture directory with
`--replay label=recordings/...` and include `replay@label` in `--active`. Each capture
contains a `rpc.jsonl` file.

## Illustrative request flow

This example shows a recorded batch overlapping with a standalone call. Each capture supplies its own requests and timing.

```mermaid
gantt
    dateFormat YYYY-MM-DD
    axisFormat Step %d
    tickInterval 1day
    todayMarker off
    section Anchor
    eth_blockNumber                :anchor, 2000-01-01, 1d
    section Capture
    Recorded JSON-RPC batch        :batch, after anchor, 2d
    Overlapping standalone request :overlap, after anchor, 1d
    Next recorded request group    :next, after batch overlap, 1d
```

## Request details

| Phase | Requests | Count and scheduling |
| --- | --- | --- |
| Anchor block numbers | `eth_blockNumber()` on the target | 1 request even for a capture with no wallet RPCs |
| Recreate wallet traffic | Methods and parameters from the capture | Sends the recorded batches and overlaps requests where the recording did. `--replay-speed` defaults to 1. `--replay-max-gap-ms` can cap each recorded gap before scaling. |
| Remap selectors | Live block numbers replace mapped recorded selectors | Explicit block numbers near the recorded head are shifted to the live head. Transaction values, call data, inputs and gas fields are preserved. |
| Omit captured sends | `eth_sendRawTransaction` and `eth_sendTransaction` are skipped | Other captured lookups run normally, including lookups by recorded transaction hash. |

These counts cover committed wallet RPC items. The replay anchor is additional.

| Capture | Recorded items | Replayed items | Main requests |
| --- | --- | --- | --- |
| [MetaMask setup](../../../recordings/metamask-setup) | 10 | 10 | Network detection, head and block reads, and `eth_call` |
| [MetaMask locked background](../../../recordings/metamask-13.57.0/01-locked-background) | 1 | 1 | `net_version` |
| [MetaMask open and idle](../../../recordings/metamask-13.57.0/02-open-idle) | 22 | 22 | Head polling and Multicall3 balance refreshes |
| [MetaMask send](../../../recordings/metamask-13.57.0/03-send) | 40 | 39 | Contract probes, balance and nonce reads, gas estimation and transaction lookups |
| [Rabby open and idle](../../../recordings/rabby-0.94.17/01-open-idle) | 0 | 0 | No custom RPC traffic in the capture |
| [Rabby custom network view](../../../recordings/rabby-0.94.17/02-custom-network-view) | 1 | 1 | `eth_getBalance` |

`requests` counts replayed wallet items. `failedAsRecorded` counts replay failures for items
that also errored in the capture. `failedRequests` counts replay failures for items whose
recorded calls did not error. `replayedMs` includes the replay timing and outstanding RPC work.
The capture guide covers [other HTTP traffic from the wallets](../../real-wallet-profiles.md#non-rpc-traffic-what-bypasses-the-rpc).

Implementation in [`replay.mjs`](../../../src/scenarios/replay.mjs).
