# Light client benchmarks

Wallet-shaped JSON-RPC benchmarks for Ethereum light clients. The harness starts each client
from empty state and records its whole lifetime, from container start to serving verified
reads. It then replays the request patterns real wallets and dapps send. Every request and
response is written to a timeline, so you can see where time goes and compare clients on the
same workload.

The first comparison is the Nethermind light client with and without hosted personal accounts
(`--host-accounts`). A public full-node RPC runs alongside as a reference point.

## What a run measures

1. **Lifecycle.** Every target starts at the same moment with fresh state. The harness polls
   `/status` every 500 ms for startup stages: checkpoint, beacon, bootstrap, execution, running.
   It also records RPC initialization, the first fresh authenticated head and hosted-account
   readiness. Like a wallet opening, it retries `eth_getBalance` once a second until the first
   verified balance is served.
2. **Active scenarios.** These run on one target at a time, in an order that rotates per
   scenario, so targets don't compete for bandwidth or peers while being measured.
3. **Passive scenarios.** These run on all targets at once for several minutes: wallet
   liveness polling and WebSocket subscriptions.
4. **Sampling** every 5 s throughout: peers, authenticated heads and hosted slots from
   `/metrics`; CPU, memory and network from `docker stats`; and the reference head, for head lag.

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
- `summary.json`: per-target milestones, scenario metrics, latency per method and per step,
  errors and resources.
- `run.json`: run metadata, including image IDs, arguments, host, clock offset and options.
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

Options: `--active` and `--passive` (comma-separated scenario lists; `id@label` repeats a
scenario under its own lane), `--idle-ms`, `--realtime-ms`, `--ready-timeout-ms`,
`--hosted-timeout-ms`, `--run-id`, `--out`.

`--broadcast` sends `wallet.sendValueWei` (0.0001 ETH) from `wallet.sender` to
`wallet.recipient` in `config/sepolia.json`, once per target with `"send": true`. Before
signing, the harness checks that the key matches the sender and the chain ID matches. It
refuses gas above `maxGas` and fee caps above `maxFeeWei`, because gas and fees come from the
system under test. Use disposable testnet keys only. Keys are read from the environment and
never written to results.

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
- **Variance.** P2P conditions vary from run to run (peers, SNAP availability, optimistic
  update gossip). Compare targets within one run, where they share network conditions and
  chain state. Repeat runs before drawing conclusions from small differences.
- **Wallet models.** The request sequences are reconstructed from recordings (Kohaku) and from
  public wallet behaviour (MetaMask's network, block, account and token controllers and its
  nonce tracker). They approximate, rather than replay, a specific wallet version.
