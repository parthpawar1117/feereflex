# FeeReflex benchmark: rehearsal-omni-sim

> **Rehearsal, not a live result.** Run on local forks of Base Sepolia, Unichain Sepolia and Lasna with a local stand-in for Reactive Network (bench/relay-sim.ts). The latency below is the stand-in's configured delay, not Reactive Omni's. It proves the pipeline and the accounting work end to end.

Source: `rehearsal-omni-sim-2026-11-15T11-36-12-797Z.json` · commit `e5246f7` · started 2026-11-15T11:36:12.848Z · 24 loops · shock ±200 bps · Swap event sign convention detected: swapper

## Full-loop latency (lead swap on Base → reference stored by the hook on Unichain)

Delivered: **24/24** loops.

| Measure | n | min | p50 | p95 | max |
|---|---|---|---|---|---|
| Wall clock: origin receipt seen → callback seen (ms) | 24 | 2083 | 2599 | 5552 | 5982 |

Chain-timestamp rows are omitted: auto-mining forks advance their clock at least 1 s per block, so under heavy traffic fork time runs ahead of wall-clock time and the numbers are meaningless. On live chains they are reported.

Wall-clock figures include RPC polling (every 150 ms), so they are an upper bound on the true loop time.

## LP savings vs arbitrageur speed

After each shock, a rational arbitrageur trades the guarded pool and an identical plain 0.30% control pool after the same delay, then keeps trading both until neither is profitable. Extraction = arbitrageur profit valued at the true (lead) price, which is exactly what LPs lose.

**Headline metric is the conservative one:** a loop where the arbitrageur lost money on the guarded pool counts as 0 extraction, not as a gain for LPs. "Delay" is when the benchmark bot *sends* its trade after seeing the origin receipt over a public RPC; the trade executes about a Unichain block later.

| Arb send delay | loops | arb paid FeeReflex fee | arb lost money | extracted from control | extracted from guarded | LP loss reduction (conservative) | raw |
|---|---|---|---|---|---|---|---|
| 0 ms | 4 | 0/4 | 0/4 | 0.02 | 0.02 | **0.6%** | 0.6% |
| 1000 ms | 4 | 0/4 | 0/4 | 0.02 | 0.02 | **0.0%** | 0.0% |
| 2500 ms | 4 | 4/4 | 0/4 | 0.02 | 0.01 | **74.9%** | 74.9% |
| 4000 ms | 4 | 4/4 | 0/4 | 0.02 | 0.00 | **75.9%** | 75.9% |
| 6000 ms | 4 | 4/4 | 0/4 | 0.02 | 0.00 | **75.2%** | 75.2% |
| 9000 ms | 4 | 4/4 | 0/4 | 0.02 | 0.00 | **75.9%** | 75.9% |
| **all** | 24 | 16/24 | 0/24 | 0.12 | 0.06 | **49.4%** | 49.4% |

Amounts are test-token units (token1 of the guarded pool), valued at the lead pool's post-shock price.

## Every loop

| # | delay | origin (Base) | react (Lasna) | callback (Unichain) | loop ms | guarded arb fee | control arb fee |
|---|---|---|---|---|---|---|---|
| 0 | 0 | `0x1d878c52…` | `0x6a4560d8…` | `0xda89af3e…` | 4669 | 3000 | 3000 |
| 1 | 1000 | `0x6c12c607…` | `0x1b697117…` | `0x48d6e349…` | 2594 | 3000 | 3000 |
| 2 | 2500 | `0xca3f1b19…` | `0x7eb55d30…` | `0x27ab54b7…` | 2425 | 11400 | 3000 |
| 3 | 4000 | `0xdb7d1e00…` | `0x70fe5999…` | `0xa87d2fc9…` | 2087 | 11280 | 3000 |
| 4 | 6000 | `0x13d0d298…` | `0xb60f21bd…` | `0x37e35969…` | 3947 | 11400 | 3000 |
| 5 | 9000 | `0xa52fb1b7…` | `0x9f3ab928…` | `0x6d482b6d…` | 4448 | 11280 | 3000 |
| 6 | 0 | `0x2e27870e…` | `0xf190b03e…` | `0xa73057de…` | 5552 | 3000 | 3000 |
| 7 | 1000 | `0xb3e681ba…` | `0x33e00800…` | `0xe179cdbc…` | 2451 | 3000 | 3000 |
| 8 | 2500 | `0xc9a6324e…` | `0x7c22276d…` | `0xb7bcaa2c…` | 2599 | 11400 | 3000 |
| 9 | 4000 | `0x503d4535…` | `0x023598a6…` | `0x6ef276e5…` | 2517 | 11280 | 3000 |
| 10 | 6000 | `0x9854a661…` | `0x1c6ceb17…` | `0x464ef197…` | 4656 | 11400 | 3000 |
| 11 | 9000 | `0xc89bd5ee…` | `0x694d7ab9…` | `0x64cee0e8…` | 4469 | 11280 | 3000 |
| 12 | 0 | `0xb80d2dc7…` | `0x62ac4660…` | `0x5c2ac44d…` | 5982 | 3000 | 3000 |
| 13 | 1000 | `0xca93e656…` | `0xe1576de5…` | `0xe8ba49ba…` | 2441 | 3000 | 3000 |
| 14 | 2500 | `0xa7598635…` | `0x30ef64fa…` | `0x93957247…` | 2566 | 11400 | 3000 |
| 15 | 4000 | `0xf0bc9e78…` | `0x342ffae2…` | `0x5855ee02…` | 2371 | 11280 | 3000 |
| 16 | 6000 | `0xef209b6a…` | `0x80dc78de…` | `0xa5909740…` | 4589 | 11400 | 3000 |
| 17 | 9000 | `0xffdaa909…` | `0x1b5f9040…` | `0xbb70e52b…` | 3996 | 11280 | 3000 |
| 18 | 0 | `0xdc23eeed…` | `0x64b751f6…` | `0x8c36c1dc…` | 5286 | 3000 | 3000 |
| 19 | 1000 | `0xdc2ee278…` | `0x113a09b4…` | `0xb2df76ca…` | 2472 | 3000 | 3000 |
| 20 | 2500 | `0x34b3b4d7…` | `0x7fb9c6e5…` | `0x0bd3bc54…` | 2427 | 11400 | 3000 |
| 21 | 4000 | `0x984f7edc…` | `0xff1ec657…` | `0x58561469…` | 2083 | 11280 | 3000 |
| 22 | 6000 | `0x5778a35f…` | `0x2c236078…` | `0xeecfa2af…` | 4526 | 11400 | 3000 |
| 23 | 9000 | `0x2733c437…` | `0xd9e57306…` | `0x7391af99…` | 4890 | 11280 | 3000 |
