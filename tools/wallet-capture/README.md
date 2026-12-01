# Wallet capture

Drivers that record what real browser wallets send to an RPC. Each session starts Chrome for
Testing with one wallet extension and a dedicated profile. The wallet's network RPC points at
[`../record-proxy.mjs`](../record-proxy.mjs), which records every JSON-RPC request and response
with timing; `netlog.mjs` records the extension's other HTTP traffic over CDP (host, path,
status, no bodies). Send recordings keep the response and timing and omit signed transaction
request parameters. Phases are marked in the recording.

## Setup used for `recordings/`

- `LCB_CAPTURE_DIR` (default `C:/Temp/lcb-browser`) holds:
  - `cft/`: Chrome for Testing 158.0.8127.36. With the default capture directory, run
    `npx @puppeteer/browsers install chrome@158.0.8127.36 --path C:/Temp/lcb-browser/cft`.
    Branded Chrome ignores `--load-extension`.
  - `metamask-13.57.0/`: the official `metamask-chrome-13.57.0.zip` from GitHub releases (checksum verified against `SHA256SUMS`).
  - `rabby-0.94.17/`: the official `Rabby_v0.94.17.zip` from GitHub releases.
  - `profile-mm/`, `profile-rabby/`: browser profiles, never committed.
  - `mm-password.txt`: the local wallet password.
- Wallets were onboarded by importing a disposable testnet seed (`LCB_SEED_FILE` for Rabby;
  `MM_SRP` for MetaMask's `srp.mjs`), with telemetry opted out and other settings left at their
  defaults. MetaMask: Sepolia edited to add `http://127.0.0.1:8546` as its default RPC (Networks →
  Sepolia → Edit → Add RPC URL), Sepolia selected in the network filter, Account 2 added. Rabby:
  Sepolia added as a custom network with RPC `http://127.0.0.1:8548`, plus three watch-only fat
  EOAs.

## Recording a session

```sh
cd tools/wallet-capture
node session.mjs ../../recordings/metamask-13.57.0/02-open-idle "bg:30,unlock,ui:300,closeui,bg:300"
node session.mjs ../../recordings/metamask-13.57.0/03-send "unlock,ui:20,send,ui:150,closeui,bg:60"
WALLET=rabby node session.mjs ../../recordings/rabby-0.94.17/02-custom-network-view "unlock,ui:10,rabby-custom,ui:120,closeui,bg:30"
node ../scrub-recording.mjs ../../recordings/<wallet>/<capture>
node ../analyze-recording.mjs ../../recordings/<wallet>/<capture>
```

Plan steps: `bg:<s>` (wallet not shown), `unlock`, `ui:<s>` (wallet UI open), `closeui`, `send`
(MetaMask UI send of 0.0001 to Account 2; the proxy relays transactions only when the plan
contains `send`), `rabby-custom` (Rabby's Custom Network token view).

MetaMask runs under LavaMoat, which blocks Puppeteer's `waitFor*` helpers and makes
`page.goto` never resolve, so the drivers poll with `evaluate` and click by coordinates. The
session must not block its event loop while helpers run, because the recording proxy runs in
the same process.
