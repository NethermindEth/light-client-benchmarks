# Kohaku Railgun scan and shield preparation

`kohaku-railgun` reconstructs the read sequence recorded from kohaku-cli. It scans the Railgun
proxy, fetches wallet-related state and prepares a shield with a simulation and gas estimate.

## Illustrative request flow

```mermaid
gantt
    dateFormat YYYY-MM-DD
    axisFormat Step %d
    tickInterval 1day
    todayMarker off
    section Head
    eth_chainId                         :chain, 2000-01-01, 1d
    eth_blockNumber                     :head, after chain, 1d
    section History
    eth_getLogs Railgun ×8 sequential   :railgun, after head, 1d
    eth_getLogs Privacy Pools           :pools, after railgun, 1d
    section Balances
    eth_call contract reads ×8 sequential :calls, after pools, 1d
    eth_getBalance                      :balance, after calls, 1d
    section Shield
    eth_call shield preview             :preview, after balance, 1d
    eth_getBlockByNumber                :block, after preview, 1d
    eth_maxPriorityFeePerGas            :tip, after preview, 1d
    eth_estimateGas                     :gas, after block tip, 1d
```

## Request details

| Phase | Requests | Count and scheduling |
| --- | --- | --- |
| Select the head | `eth_chainId()` then `eth_blockNumber()` | 2 sequential requests. The scenario ends early if it cannot select `H`. |
| Scan Railgun history | `eth_getLogs` for the Railgun proxy from `H - 3599` through `H` | 8 sequential requests, each covering 450 inclusive blocks |
| Read Privacy Pools history | `eth_getLogs` with the configured address and topics | 1 request for 500 inclusive blocks starting at `H - 20000` |
| Read contract state | `eth_call(call, "latest")` for Railgun root history, token balances, registry and ENS | 8 sequential requests in the configured order |
| Read native balance | `eth_getBalance(sender, "latest")` | 1 request after the contract reads |
| Preview the shield | `eth_call(shield, "latest")` | 1 simulation through the target RPC |
| Read fee inputs | `eth_getBlockByNumber("latest", false)` and `eth_maxPriorityFeePerGas()` | 2 in parallel |
| Estimate the shield | `eth_estimateGas(shield)` | 1 request after the fee probes |

The contract state sequence reads Railgun `rootHistory`, three ERC-20 `balanceOf` calls,
an account registry lookup, ENS reverse resolution, a second account registry lookup and a
registry lookup with an account and index. The [network config](../../../config/sepolia.json)
contains the call data and filters.

A full run sends 24 requests. `railgunScanMs` marks the end of the Railgun scan.
`shieldReadyMs` marks the completion of simulation, fee probes and gas estimation. These
timings are cumulative from scenario start and can include failed requests, which are counted
separately. The harness reports returned Railgun logs and the shield gas estimate when available.

Implementation in [`kohaku-railgun.mjs`](../../../src/scenarios/kohaku-railgun.mjs).
