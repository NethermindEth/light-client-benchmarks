# WebSocket heads and logs

`realtime-heads` models an activity feed listening for heads and token events. It uses the
first token in the fat-account list. Set the listening interval with `--realtime-ms`.
The default interval is three minutes after the subscription setup completes.

## Illustrative request flow

The target and reference each open their head subscription before opening the log subscription. Head notifications can arrive during log setup.

```mermaid
gantt
    dateFormat YYYY-MM-DD
    axisFormat Step %d
    tickInterval 1day
    todayMarker off
    section Target
    eth_subscribe newHeads          :targetheads, 2000-01-01, 1d
    eth_subscribe logs              :targetlogs, after targetheads, 1d
    newHeads notifications          :targetheadstream, after targetheads, 3d
    Transfer log notifications      :targetlogstream, after targetlogs, 2d
    section Reference
    eth_subscribe newHeads          :refheads, 2000-01-01, 1d
    eth_subscribe logs              :reflogs, after refheads, 1d
    newHeads notifications          :refheadstream, after refheads, 3d
    Transfer log notifications      :reflogstream, after reflogs, 2d
```

## Request details

| Phase | Requests and events | Count and scheduling |
| --- | --- | --- |
| Open head stream | `eth_subscribe("newHeads")` | 1 on the target and 1 on the reference when available |
| Open token event stream | `eth_subscribe("logs", {address: token, topics: [TransferTopic]})` | 1 per endpoint after its head subscription succeeds |
| Listen | `eth_subscription` notifications | Count varies with the chain and subscription availability. Each subscription uses its own socket. |
| Finish | Close the open sockets | The harness closes the connections directly. |

Setup runs concurrently across the endpoints. An endpoint without a WebSocket URL records an
unsupported subscription. Head delay is arrival time corrected by the host clock offset
minus block timestamp. Logs are counted by block number and log index, ignoring removed
notifications. Missed heads and logs are compared over the reference window from the first
target head through one block before the earlier endpoint tip. Check `comparedHeads` and
`comparedLogs` for the number of observations in that window.

Implementation in [`realtime-heads.mjs`](../../../src/scenarios/realtime-heads.mjs).
