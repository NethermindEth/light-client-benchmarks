# Light client benchmarks

Wallet-shaped JSON-RPC benchmarks for Ethereum light clients. The harness records startup from
container launch to the first successful balance response. It then runs the request patterns
wallets and dapps send. Every request and
response is written to a timeline, so you can see where time goes and compare clients on the
same workload.

The first comparison is the Nethermind light client with and without hosted personal accounts
(`--host-accounts`). A public full-node RPC runs alongside as a reference point.

## What a run measures

1. **Lifecycle.** Container launches are concurrent. The harness starts each target from a
   fresh container and retries `eth_getBalance` until it observes a valid quantity. It records
   the start and end of the successful request and keeps all attempts in the timeline. First
   balance measures service readiness. The target description and separate correctness checks
   describe verification and provider behavior. A hosted RPC has only a probe time.
   For Nethermind, polls of `/status` show checkpoint acceptance, the first finalized
   execution head exposed by the RPC service, fresh latest head and hosted-account readiness.
   These are observation times with a 500 ms polling interval during startup.
2. **Active scenarios.** One target runs at a time in rotating order while all targets stay
   online. Use single-target runs when comparing background bandwidth or peer behavior.
3. **Quiet idle.** An optional interval pauses the benchmark's target and reference HTTP polls
   and scenarios, leaving background synchronization active. Use `--quiet-ms` to set it.
4. **Passive scenarios.** On all ready targets, wallet liveness polling and WebSocket
   subscriptions run for several minutes.
5. **Resources.** The harness samples container resources about every five seconds and at
   phase boundaries. The local Linux [Docker Engine stats API](https://docs.docker.com/reference/api/engine/version/v1.57/operations/ContainerStats/) supplies exact cumulative interface
   bytes and CPU time, plus cgroup working set, anonymous memory and file-backed pages.
   Docker CLI fallback is approximate and provides whole-run samples. The default telemetry
   uses `/status` for Nethermind. `--peer-metrics` adds heavier Prometheus scrapes for
   peer counts and published process and managed-memory gauges.

| Scenario | Basis | Models | Measures |
| --- | --- | --- | --- |
| `metamask-open` | Reconstructed; [differs from real MetaMask](docs/real-wallet-profiles.md) | A MetaMask-style popup opening on a custom RPC: `eth_chainId`/`net_version`, block tracker, EIP-1559 detection, balances and EIP-7702 `eth_getCode` checks for 3 accounts, a Multicall3 sweep of 8 token balances per account, fee estimation | Time until balances are shown, time until the portfolio is complete |
| `kohaku-railgun` | **Recorded** (kohaku-cli) | Kohaku wallet traffic recorded from kohaku-cli: a sequential 450-block `eth_getLogs` scan of the Railgun proxy over 3,600 blocks, a Privacy Pools log range ~20k blocks back, registry, ENS and token reads, then shield `eth_call` and `eth_estimateGas` | Scan time, time until the shield is ready to sign |
| `portfolio-fat` | Synthetic | A portfolio tracker over "fat" accounts (the busiest EOAs and most active ERC-20s, found by `tools/find-fat-accounts.mjs`): 32 individual `balanceOf` calls at concurrency 4, the same reads as one Multicall3, 512-block Transfer history, `eth_getProof` | Deep-trie read latency, log-filter cost. Also cross-checks results against the reference at a pinned block (**correctness**) |
| `dapp-burst` | Synthetic | A dapp page load: a 16-call JSON-RPC batch, then 50 concurrent reads | Tail latency and admission limits under concurrency |
| `metamask-send` | Reconstructed; [differs from real MetaMask](docs/real-wallet-profiles.md) | The send flow: nonce at the latest block number (MetaMask's nonce tracker), recipient code check, gas and fee estimation, a viem/ethers-style `pending` nonce probe, local signing, `eth_sendRawTransaction` through the target, receipt polling on target and reference | Preparation time, relay, time until the receipt is visible on the target compared with the reference, nonce after inclusion |
| `history-lookups` | Synthetic | Activity tab: the run's own transaction and receipt by hash, a block with full transactions, block receipts, balances at explicit recent blocks and at `finalized` | Historical-read latency and coverage |
| `metamask-open@reopen` | Reconstructed | The wallet opened again later in the run | The effect of warm caches |
| `metamask-idle` (passive) | Reconstructed; [differs from real MetaMask](docs/real-wallet-profiles.md) | A wallet left open: `eth_blockNumber` every 12 s, then a balance and token refresh on every new block | Availability, `-32001` freshness errors, head lag behind the reference |
| `replay@<label>` | **Recorded** (real MetaMask 13.57.0 and Rabby 0.94.17 sessions in [`recordings/`](recordings/)) | The exact requests, batches and timing of a captured wallet session, with pinned block numbers remapped to the live head; `eth_sendRawTransaction` is skipped | Per-request latency and failures that differ from the recording |
| `realtime-heads` (passive) | Synthetic | Activity feeds and bots: `eth_subscribe` to `newHeads` and to Transfer `logs` of the most active token | Delay from block timestamp to notification, heads and logs missed compared with the reference |

[Benchmark request tables](docs/benchmarks/README.md) describe the workload, request order, counts, and metrics for each scenario and the startup probe.

Real wallet captures and how they differ from the assumed scenarios: [docs/real-wallet-profiles.md](docs/real-wallet-profiles.md). To record more wallets, see [tools/wallet-capture](tools/wallet-capture/README.md).

## Results

Each run writes `results/<run-id>/`:

- `report.html`: a self-contained report with an at-a-glance comparison, a lifecycle chart, the
  whole-run request timeline, per-scenario waterfalls (hover shows method, step, parameters,
  timing and result), latency by method, an error catalogue and hosted-account refreshes.
- `timeline.jsonl`: every request (`rpc`), subscription notification, startup stage, milestone,
  resource sample and scenario result, with wall-clock timestamps.
- `summary.json` contains per-target milestones, scenario metrics, latency by method and step,
  RPC envelope and item failures, plus resource summaries for startup, active, quiet and
  passive windows. The memory sample at or after ten minutes includes its exact offset.
- `run.json` records image IDs, arguments, host, clock offset, options and input hashes.
- `<target>/container.log`, `<target>/container-inspect.json`: the client's own logs.

See [results/README.md](results/README.md) for an index of published runs and their findings.

## Running

Requirements: Node.js 24+, Docker, outbound P2P (the light client dials public beacon and
execution peers), and a reference RPC.

```sh
npm ci
# Build the light client image from a Nethermind checkout (tag must match targets/*.json):
docker build -f tools/LightClient/Dockerfile --build-arg COMMIT_HASH=883a284c37 -t lcb/nethermind-lc:883a284c37 <nethermind-checkout>
# Refresh fat accounts (optional; the committed list is used otherwise):
npm run find-fat-accounts
# Full comparison, read-only (the send scenario stops before signing):
node src/run.mjs --targets nethermind-lc,nethermind-lc-hosted,publicnode
# Including real Sepolia transactions from the configured testnet sender:
LCB_SENDER_KEY=0x... node src/run.mjs --targets nethermind-lc,nethermind-lc-hosted,publicnode --broadcast
# Regenerate a report:
node src/report.mjs results/<run-id>
```

Set `--active` and `--passive` with comma-separated scenario lists. Use `id@label` to
repeat a scenario under its own lane, and an empty list to skip a group. The other options are
`--idle-ms`, `--realtime-ms`, `--ready-timeout-ms`, `--hosted-timeout-ms`,
`--quiet-ms`, `--peer-metrics`, `--run-id` and `--out`. Each run ID needs a new results
directory. The harness resolves Docker image IDs from the local cache before starting timers.

This run measures cold startup followed by ten minutes of background synchronization.

```sh
node src/run.mjs --targets=nethermind-lc --active= --passive= --quiet-ms=600000 --run-id=lc-cold-1
```

`--broadcast` sends `wallet.sendValueWei` (0.0001 ETH) from `wallet.sender` to
`wallet.recipient` in `config/sepolia.json`, once per target with `"send": true`. Before
signing, the harness checks that the key matches the sender and the chain ID matches. It
refuses gas above `maxGas` and fee caps above `maxFeeWei`, because gas and fees come from the
system under test. Use disposable testnet keys only. Keys are read from the environment and
never written to results.

[Run Myotis and Helios alongside the Nethermind targets](docs/additional-sepolia-clients.md).

### Adding a client

Add `targets/<id>.json`. Docker targets get a fresh container per run, with the RPC port mapped
to `127.0.0.1:28545 + 10 × index`:

```json
{
  "id": "my-client",
  "label": "My client",
  "description": "What it is and how it verifies",
  "kind": "docker",
  "image": "org/client:tag",
  "args": ["--network", "${network}"],
  "ports": { "rpc": 8545, "tcp": [30303, 9000], "udp": [30303, 9000] },
  "wsPath": "/ws",
  "send": true
}
```

`statusPath` and `metricsPath` are optional. Without them, readiness is the first successful
`eth_getBalance`, and only head and Docker resources are sampled. `kind: "remote"` with
`url`/`wsUrl` benchmarks an already running endpoint.

## Method notes and caveats

- **Clock.** Block-timestamp delays are corrected with an SNTP-measured offset recorded in
  `run.json`, because hosts can drift by seconds.
- **Remote reference.** The reference is a public endpoint behind a load balancer: its numbers
  include internet round trips and provider caches, and its backends can disagree about the
  head. It is a point of comparison for "a wallet on hosted RPC", not a local full node.
- **Variance.** Match the checkpoint, workload, host, image and resource settings across
  repeated runs. Alternate baseline and candidate runs on the same host for traffic and
  memory comparisons. A concurrent comparison shares the network period and can cause peer
  or bandwidth contention.
- **Traffic.** Container counters include **all** network traffic across container interfaces.
  The timeline and phase summary separately record observer status, Prometheus and head
  response body sizes and scenario JSON-RPC HTTP body sizes. These are application bytes.
  Headers, framing and transport overhead stay in the Docker counters.
- **Memory.** Working set is cgroup total memory minus inactive file pages. The anonymous
  and file-backed metrics are Linux cgroup counters. Anonymous memory includes managed and
  native allocations. Sampled peaks can miss between-sample spikes.
- **Timing.** Resource windows use host observation time, including the snapshot call delay.
  Startup traffic is cumulative from the fresh container. Quiet idle runs for the requested
  duration after readiness, so its end differs from ten minutes after launch.
- **Wallet models.** The request sequences are reconstructed from recordings (Kohaku) and from
  public wallet behaviour (MetaMask's network, block, account and token controllers and its
  nonce tracker). They approximate, rather than replay, a specific wallet version.
