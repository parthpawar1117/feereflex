# FeeReflex benchmark: rehearsal-legacy-sim

> **Rehearsal, not a live result.** Run on local forks of Base Sepolia, Unichain Sepolia and Lasna with a local stand-in for Reactive Network (bench/relay-sim.ts). The latency below is the stand-in's configured delay, not Reactive Omni's. It proves the pipeline and the accounting work end to end.

Source: `rehearsal-legacy-sim-2026-11-15T11-39-46-517Z.json` · commit `e5246f7` · started 2026-11-15T11:39:46.564Z · 12 loops · shock ±200 bps · Swap event sign convention detected: swapper

## Full-loop latency (lead swap on Base → reference stored by the hook on Unichain)

Delivered: **12/12** loops.

| Measure | n | min | p50 | p95 | max |
|---|---|---|---|---|---|
| Wall clock: origin receipt seen → callback seen (ms) | 12 | 8331 | 10516 | 10719 | 10719 |

Chain-timestamp rows are omitted: auto-mining forks advance their clock at least 1 s per block, so under heavy traffic fork time runs ahead of wall-clock time and the numbers are meaningless. On live chains they are reported.

Wall-clock figures include RPC polling (every 150 ms), so they are an upper bound on the true loop time.

## LP savings vs arbitrageur speed

After each shock, a rational arbitrageur trades the guarded pool and an identical plain 0.30% control pool after the same delay, then keeps trading both until neither is profitable. Extraction = arbitrageur profit valued at the true (lead) price, which is exactly what LPs lose.

**Headline metric is the conservative one:** a loop where the arbitrageur lost money on the guarded pool counts as 0 extraction, not as a gain for LPs. "Delay" is when the benchmark bot *sends* its trade after seeing the origin receipt over a public RPC; the trade executes about a Unichain block later.

| Arb send delay | loops | arb paid FeeReflex fee | arb lost money | extracted from control | extracted from guarded | LP loss reduction (conservative) | raw |
|---|---|---|---|---|---|---|---|
| 0 ms | 2 | 0/2 | 0/2 | 0.01 | 0.01 | **0.4%** | 0.4% |
| 1000 ms | 2 | 0/2 | 0/2 | 0.01 | 0.01 | **0.0%** | 0.0% |
| 2500 ms | 2 | 0/2 | 0/2 | 0.01 | 0.01 | **0.0%** | 0.0% |
| 4000 ms | 2 | 0/2 | 0/2 | 0.01 | 0.01 | **0.0%** | 0.0% |
| 6000 ms | 2 | 0/2 | 0/2 | 0.01 | 0.01 | **0.0%** | 0.0% |
| 9000 ms | 2 | 0/2 | 0/2 | 0.01 | 0.01 | **0.0%** | 0.0% |
| **all** | 12 | 0/12 | 0/12 | 0.06 | 0.06 | **0.1%** | 0.1% |

Amounts are test-token units (token1 of the guarded pool), valued at the lead pool's post-shock price.

## Every loop

| # | delay | origin (Base) | react (Lasna) | callback (Unichain) | loop ms | guarded arb fee | control arb fee |
|---|---|---|---|---|---|---|---|
| 0 | 0 | `0x2187f393…` | `0x4c5f2592…` | `0xf1d7e54e…` | 8331 | 3000 | 3000 |
| 1 | 1000 | `0x21023631…` | `0x715a91ed…` | `0xc4be7cfa…` | 10516 | 3000 | 3000 |
| 2 | 2500 | `0xac9939e8…` | `0x3cc0a2ea…` | `0x67ef65f6…` | 10402 | 3000 | 3000 |
| 3 | 4000 | `0x47c4fb41…` | `0xbdbc5fac…` | `0xaac5e06a…` | 10719 | 3000 | 3000 |
| 4 | 6000 | `0xfe756fc3…` | `0xc4023e2b…` | `0x5796e3f1…` | 10433 | 3000 | 3000 |
| 5 | 9000 | `0x99371efa…` | `0x149acda9…` | `0x4a5919ea…` | 10485 | 3000 | 3000 |
| 6 | 0 | `0xc3d7c8d1…` | `0x0153c6cb…` | `0x18bba74b…` | 10598 | 3000 | 3000 |
| 7 | 1000 | `0x495d5c3e…` | `0xf0b08ab1…` | `0x2900f360…` | 10648 | 3000 | 3000 |
| 8 | 2500 | `0xeeea1abe…` | `0x233e3a8c…` | `0x5e2ea83a…` | 10540 | 3000 | 3000 |
| 9 | 4000 | `0x3f91adf2…` | `0xc22eb282…` | `0xab3a36c7…` | 10658 | 3000 | 3000 |
| 10 | 6000 | `0x1ba917d1…` | `0x81d0cc42…` | `0x859d44e7…` | 10558 | 3000 | 3000 |
| 11 | 9000 | `0x53c070ed…` | `0x0a38f31a…` | `0x58a4175e…` | 10471 | 3000 | 3000 |
