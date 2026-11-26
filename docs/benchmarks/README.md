# Benchmark request tables

Each guide begins with an illustrative request timeline. Bars that start together show parallel
work. The tables give exact requests and counts for the committed Sepolia configuration.
Account and token selections come from
[the network config](../../config/sepolia.json) and [the fat-account list](../../config/sepolia-fat-accounts.json).

| Benchmark | Activity | When it runs |
| --- | --- | --- |
| [First balance](first-balance/README.md) | Probe service readiness and observe startup milestones | At startup for each target |
| [`metamask-open`](metamask-open/README.md) | Detect the chain and load balances, tokens and fees | Default active |
| [`kohaku-railgun`](kohaku-railgun/README.md) | Scan Railgun logs and prepare a shield | Default active |
| [`portfolio-fat`](portfolio-fat/README.md) | Read busy accounts, token balances, history and proofs | Default active |
| [`dapp-burst`](dapp-burst/README.md) | Batch token metadata and send a burst of independent reads | Default active |
| [`metamask-send`](metamask-send/README.md) | Prepare an ETH transfer, with an optional broadcast and confirmation phase | Default active |
| [`history-lookups`](history-lookups/README.md) | Read transaction history, receipts and older balances | Default active |
| [`metamask-open@reopen`](metamask-open/README.md#warm-reopen) | Repeat wallet open after other workloads have run | Default active |
| [`metamask-idle`](metamask-idle/README.md) | Poll the head and refresh an open wallet | Default passive |
| [`realtime-heads`](realtime-heads/README.md) | Receive WebSocket head and token event notifications | Default passive |
| [`replay@label`](replay/README.md) | Replay a captured MetaMask or Rabby session | Opt-in |

Request counts refer to JSON-RPC items. A batch carries several items in one HTTP request.
The tables group related requests by phase and call out parallel work, conditional requests and
reference traffic. `H` denotes the target block height when a scenario derives explicit block
numbers from it.

Select lanes with `--active` and `--passive`. A suffix such as `@reopen` gives a repeated scenario
its own report lane. The runner rotates targets between active lanes and runs passive lanes
concurrently. Use [the run instructions](../../README.md#running) for prerequisites.

The chart axis numbers are illustrative steps. The scenario waterfall in `report.html` and the
`rpc` events in `timeline.jsonl` show the actual parameters, timings and responses for each run.
See [the root README](../../README.md#results)
for the output files.
