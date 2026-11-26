# First balance

The runner starts each Docker target in a fresh container and probes `wallet.sender` for a
balance. For an already running remote endpoint, it records probe time. Targets start
concurrently. The workload begins on serving targets after all startup checks finish.

| Request | Frequency | What the harness records |
| --- | --- | --- |
| `eth_getBalance(sender, "latest")` | One in flight at a time. Failed attempts are retried about 1 s later while the ready budget remains. | The `first-balance-probe` timeline records each attempt. The first successful balance response marks readiness. A zero balance counts as a success. |
| HTTP `GET /status` | About every 500 ms during startup on targets that expose a `statusPath`. | Startup stage transitions, RPC initialization, first finalized head, a fresh latest head and hosted-account progress when available. |
| HTTP `GET /metrics` or `eth_blockNumber()` | The sampler reads an available telemetry source and probes the reference head. | Head height, available peer metrics and reference head observations outside the readiness probe. |

The default ready budget is 20 minutes per target with a 30 s cap per balance request.
`--ready-timeout-ms` sets the overall budget. A target with `waitForHosted` can wait separately
for all hosted accounts to become current before running workloads. That wait uses
`--hosted-timeout-ms` and has its own milestone.

Find the first successful `first-balance-probe` RPC event in `timeline.jsonl`. Use its
`startMs` and `endMs` for the successful request’s duration. The startup milestone
measures elapsed time to readiness. The target description explains its verification
path. The portfolio scenario checks selected values against a reference at a pinned block.

Implementation in [the runner](../../../src/run.mjs) and [lifecycle monitoring](../../../src/lifecycle.mjs).
