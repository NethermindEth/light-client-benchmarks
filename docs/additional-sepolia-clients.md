# Additional Sepolia clients

Myotis and Helios are opt-in targets. Both use the same Sepolia workload and PublicNode reference as Nethermind. The harness starts a new container and publishes each wallet RPC on a loopback host port.

```sh
npm ci
docker build --platform linux/amd64 -f targets/myotis.Dockerfile -t lcb/myotis:28e6eee8 targets
docker build --platform linux/amd64 -f targets/helios.Dockerfile -t lcb/helios:0.12.0 targets
node src/run.mjs --network sepolia --targets myotis,helios,publicnode
```

Add `myotis,helios` to an existing Nethermind run's target list to include all clients in one report. Both additional targets run transaction preparation in dry-run mode even if a run enables broadcasting for other targets.

## Myotis

The image builds the pinned upstream `myotis-rpcd` workspace package with its lockfile and Rust toolchain. The benchmark gives the standalone Rust daemon a fresh trusted Sepolia beacon root and slot from Lodestar over HTTPS. The daemon fetches the bootstrap and subsequent consensus and execution data over P2P. To use your own trusted anchor, append both `--checkpoint-root` and `--checkpoint-slot` to the target's `args`. To use the embedded checkpoint within its weak-subjectivity window, remove `CHECKPOINT_RPC` from the target's `env`. Bootstrap and SNAP availability depend on live peers. [Pinned daemon documentation](https://github.com/VesperBats/myotis/blob/28e6eee8152f62500fba71d01d8544745240c58f/rust/myotis-rpcd/README.md)

This target serves HTTP RPC. The WebSocket lane reports unsupported subscriptions. Historical log coverage depends on an index watchlist, which this target leaves empty to measure a fresh node.

## Helios

The image verifies the checksum of the Linux binary from Helios 0.12.0. It takes its first trusted checkpoint from the Lodestar Sepolia Beacon REST endpoint over HTTPS, with strict checkpoint age validation. It fetches subsequent, signed light-client updates from Lodestar and execution proofs from Tenderly. Its proof-serving window affects older authenticated state reads. This release advances from the finality-update route, so the age of that route’s attested header affects readiness. Helios also validates update slots against the host clock. Use the target's `env` object to configure alternate public Sepolia providers (`CHECKPOINT_RPC`, `CONSENSUS_RPC`, `EXECUTION_RPC`) or an explicit trusted `CHECKPOINT`. [Release](https://github.com/a16z/helios/releases/tag/0.12.0) · [Configuration](https://github.com/a16z/helios/blob/0.12.0/config.md)

Helios supports `newHeads` subscriptions. The logs subscription may report unsupported. [RPC methods](https://github.com/a16z/helios/blob/0.12.0/rpc.md)

## Reading the report

The common cold-start milestone is the first successful `eth_getBalance` for the benchmark account. Both added targets sample authenticated head height through RPC and container resources through Docker. Nethermind-specific startup stages and peer gauges are available on the Nethermind targets. Treat unsupported methods as coverage differences and use matching successful steps for latency comparisons.
