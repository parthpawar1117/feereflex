# FeeReflex

> On 1 December 2026 at 22:37 UTC, the ETH price moved on Base. The same pair on Unichain still offered the old
> price. About 1.4 seconds later [one trade](https://uniscan.xyz/tx/0x8bd03e25718546f56bb06c0402035b76841de687b55b632250784d21442a5b96)
> took $9.84 from the people who funded that pool. The pool charged it the usual 0.05%.

**FeeReflex is a Uniswap v4 pool that raises its own fee when its price goes stale.** A reactive contract sees the
price move on Base and warns the pool on Unichain, with no server or bot of ours in between.

We built it, measured it, and then tested it against a week of real trades. The fee works. **The loop takes 2
seconds, and on the two real pools we tested that is too slow.** We publish both results, with a chart of what
each fraction of a second is worth.

**[Try the live demo](https://feereflex.vercel.app)**: replay 14 real loops, with no wallet or install.

Reactive Omni Buildathon, track **Every Second Counts**. Base Sepolia → Reactive Lasna → Unichain Sepolia.
Everything we deployed is on testnets. The mainnet part is a study of past trades.

## For judges

| Criterion | What to look at |
|---|---|
| **Execution** | [One full loop](#one-full-loop-on-chain) with five transactions. All 14 benchmark loops are in [this table](results/SUMMARY-live-corrected-final.md) |
| **Integration** | The reactive contract decides when a warning is worth sending: [`_maybePush`](src/FeeReflexReactive.sol#L170). [Why it can't be removed](docs/REACTIVE.md) |
| **Usefulness** | [Who loses money](#who-its-for), and [an honest answer on real markets](#is-2-seconds-fast-enough) |
| **Craft** | 60 contract tests that catch [36 of 36 broken safety guards](#do-the-tests-catch-a-broken-guard), 20 analysis tests, [verified source](#deployed-contracts), [threat model](docs/SECURITY.md), and a [live demo](https://feereflex.vercel.app) |
| **Measured latency** | Median **2 s** by chain time, 3.66 s by wall clock, over 14 loops. [Method](docs/RESULTS.md#latency-base-swap--hook-holds-the-new-reference-on-unichain) |

## Who it's for

People who put money in a pool and don't watch it, when the price of their pair is set somewhere else first.

When the price moves elsewhere, their pool keeps selling at the old price until someone trades it back. The trader
keeps the difference and the liquidity providers (LPs) pay for it. The research name is loss-versus-rebalancing
([Milionis et al., 2022](https://arxiv.org/abs/2208.06046)). A study of the largest Uniswap pools found that in many
of them this loss is bigger than the fees LPs earn
([Fritsch and Canidio, 2024](https://arxiv.org/abs/2404.05803)).

**Uniswap wants this solved too.** Its [November 2025 plan](https://blog.uniswap.org/unification) lists "LVR-reducing
hooks to capture more value for LPs and the protocol" among the things its team will build, and says LP returns typically
range between -$1.00 and $1.00 for every $10,000 traded.

**In the pool we studied:** LPs in the Uniswap v4 ETH/USDC 0.05% pool on Unichain lost $1,538 to stale-price trades in
one week, on $14.32 million of volume. Price moves on Base opened $271 of it. That part is what FeeReflex is built for.

## Why now

The fee only helps if the warning lands before the trade. Reactive Omni has been on mainnet since 28 October 2026.
It cut blocks from about 7 seconds to about 1, which made a 2-second loop across three chains possible.

## What it does

1. The price moves in a pool on Base.
2. Our reactive contract on Lasna sees it, compares it with the price on Unichain, and decides if the gap is worth a
   warning.
3. Reactive delivers the new price to the hook on our Unichain pool.
4. A trade that uses the old price now pays more. A trade in the other direction pays the normal fee.

```mermaid
sequenceDiagram
    participant B as Base Sepolia<br/>lead v4 pool
    participant R as Reactive Lasna<br/>FeeReflexReactive
    participant U as Unichain Sepolia<br/>v4 pool + FeeReflexHook
    participant A as Arbitrage bot
    B->>R: Swap event (price moved)
    Note over R: gap of 30 bps or more?<br/>not sent already?
    R->>U: callback: setReference(new price)
    A->>U: trade at the old price
    Note over U: fee = base + 60% × (gap − base), at most 5%
    U-->>A: price corrected, LPs paid
```

The bot still corrects the price down to the normal fee band, so the pool stays as accurate as a plain one. A warning
expires after 60 seconds, and without one the pool is an ordinary 0.30% pool. Details:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Results

**No real users yet.** It was built for this buildathon. We have testnet loops with our own pools and our own bot, and
a replay of real mainnet trades. Both can be checked with [read-only commands](#check-it-yourself).

### Does the mechanism work? Yes

14 live loops on 15 November 2026. In each one we moved the Base price by about 2%, then our bot traded the FeeReflex
pool and an identical plain pool.

| Measure | Result | 95% interval |
|---|---|---|
| Warnings delivered by Reactive | 14 of 14 | 76.8% to 100% |
| Full loop, median, chain time | 2 s | 2 to 3 s |
| Full loop, median, wall clock (upper bound) | 3,656 ms | 3,115 to 4,260 ms |
| Bot trades sent 0 to 2 s after the move that paid the higher fee | 6 of 6 | 54.1% to 100% |
| LP loss avoided when the bot allowed for the fee | about 75% (8 loops) | set by the fee formula |
| LP loss avoided over all 14 loops | 85.9% | 79.1% to 92.9% |

We chose these intervals after the run ([method](results/CONFIDENCE-INTERVALS.md)). Our bot uses public RPCs and
waits a set delay, so this says nothing about fast bots. The next test does.

### Is 2 seconds fast enough?

**Not for the two real pools we tested.** We took every swap from 26 November to 2 December 2026 and asked how much of
the loss from Base price moves arrives later than 2 seconds. Above half would mean the loop is fast enough.

We committed the method and the wording of each possible claim before computing anything:
[plan 1](docs/EVALUATION-PLAN.md) in
[`20c81b0`](https://github.com/parthpawar1117/feereflex/commit/20c81b0) and
[plan 2](docs/EVALUATION-PLAN-2.md) in
[`3821ca8`](https://github.com/parthpawar1117/feereflex/commit/3821ca8).

| Real pool on Unichain | Volume | Loss from Base moves | Median time until the trade | Loss arriving later than 2 s |
|---|---|---|---|---|
| [ETH/USDC 0.05%](results/mainnet-replay/README.md) | $14.32 million | $271 | 0.4 s | **2.2%** (1.1% to 3.8%) |
| [ETH/USDC 0.30%](results/mainnet-replay-30bps/README.md) | $13,802 | $1.30 | 0.6 s | **15.4%** (8.3% to 25.2%) |

The second result is less certain: if Unichain's clock is off by one second, its interval includes half. We picked that
pool after the first result was negative, and said in the plan that it would be the last one.

### What is each fraction of a second worth?

This is the share of the Base-opened loss in the 0.05% pool that the same fee rule recovers at different speeds. We
chose this breakdown after seeing the main result, so treat it as exploratory.

| Delay | 0 s | 0.2 s | 0.4 s | 0.6 s | 1 s | **2 s (our loop)** |
|---|---|---|---|---|---|---|
| Recovered | 81.1% | 58.3% | 39.1% | 22.5% | 3.6% | **1.8%** |

**The fee rule isn't the weak part; the delay is.** In this pool a loop has to finish in about 0.2 seconds to recover
more than half. That is a number Reactive, or anyone building this kind of hook, can aim at.

### Do the tests catch a broken guard?

**Yes, after we fixed the tests.** We broke 36 safety guards one at a time, such as "only the owner can set the reactive
contract", and ran every contract test each time. The [first run](https://github.com/parthpawar1117/feereflex/blob/d95ef51/results/MUTATION-TEST.md)
caught 26. The contracts had all 36 guards, but nothing tested the other 10. We added 8 tests, and the
[second run](results/MUTATION-TEST.md) caught all 36. We chose the list by hand, so it isn't every possible bug.

## How it compares

At least four other entries in this track protect LPs in a similar way. This is from their READMEs on 3 December 2026.

| | What it does better than us | A bot that trades before the update |
|---|---|---|
| [Lagless](https://github.com/thesithunyein/lagless) | 39 of 39 live rounds, polished site, keeps the fee up until prices match | Pays the base fee; they say so |
| [Tremor](https://github.com/Mhiah/Tremor) | Two price sources with a confidence score, and a live dashboard anyone can trigger | Pays the base fee; they tested it live and say so |
| [Parallax](https://github.com/Akinbola247/parallax-reactive) | Wallet demo, and a page for every loop | Pays the base fee; they say so |
| [Hikae](https://github.com/danelerr/hikae) | **Charges that bot too**, by holding 1% of each swap for up to 8 seconds | Pays later, from the hold |
| **FeeReflex** | | Pays the base fee. **We measured how often that happens on real pools** |

**What we add is that measurement.** In those four repositories we found no test on real market trades, and no
evaluation plan committed before its results. If you need protection from fast bots today, Hikae's design is the
closest answer here; its cost is that every trader waits for part of their output.

## How it uses Reactive Omni

| Job | Code |
|---|---|
| Subscribe to the Base pool and to our own pool | [`FeeReflexReactive.sol#L109`](src/FeeReflexReactive.sol#L109) |
| Keep both prices and decide if a move is worth a paid callback | [`_maybePush`](src/FeeReflexReactive.sol#L170) |
| Correct the warning if the price moves back, and renew it before it expires | same function, `REASON_DRIFT` and `REASON_REFRESH` |
| Ask for the callback | [`requestCallbackV_1_0`](src/FeeReflexReactive.sol#L210) |
| Check the proxy and the injected sender on Unichain | [`setReference`](src/FeeReflexHook.sol#L159) |
| Set the fee of each swap from the live price | [`quoteFee`](src/FeeReflexHook.sol#L185) |

**Notes for the Reactive team.** Four requests, each from a problem we hit ([details](docs/REACTIVE.md#feature-requests)):
1. A minimum interval on subscriptions, so spam can't drain a contract's REACT.
2. The origin block's timestamp in `LogRecord`.
3. One ID that links the origin, the reaction and the callback.
4. An official local relay for rehearsing on forks.

## Deployed contracts

Source verified on Sourcify (exact match).

| Contract | Chain | Address |
|---|---|---|
| FeeReflexReactive | Reactive Lasna (5318007) | [`0xb313C579ba754C1d04046Bd9c47eDdD88daa2eA4`](https://lasna.reactscan.net/address/0xb313C579ba754C1d04046Bd9c47eDdD88daa2eA4) |
| FeeReflexHook | Unichain Sepolia (1301) | [`0x5323057F37Af59216D7de5CA7c3e965c57f8A080`](https://sepolia.uniscan.xyz/address/0x5323057F37Af59216D7de5CA7c3e965c57f8A080) |
| FeeReflex pool (PoolId) | Unichain Sepolia | `0x1e718e93d536b597e4134dbb9eb6010d8904d4377be6f4287413109b0a273197` |
| Plain pool for comparison (PoolId) | Unichain Sepolia | `0xec1871fc64f4af562778c9b10d30432f083779b63f27b9aef4071bf9d886e952` |
| Lead pool (PoolId) | Base Sepolia (84532) | `0x33d3ba4ccca57ab35dace2e36b2186d94853af958311ff9d6bc4fd8d6bed3d00` |

### One full loop on-chain

Loop 2 of the benchmark. The warning landed 1 second after the Base block.

| Step | Transaction |
|---|---|
| 1. Price moves on Base Sepolia | [`0x2c669b8a…9103c`](https://sepolia.basescan.org/tx/0x2c669b8ac947ba1f5ac15ce3c6593c2a81bea67b17e8b4d43c1708a90459103c) |
| 2. Our contract reacts on Lasna | [`0xefbe9b28…1684b`](https://lasna.reactscan.net/tx/0xefbe9b28bd37ebe1034fd60184226d74ed63a905c0089049af84c31b0fb1684b) |
| 3. Reactive delivers the callback on Unichain Sepolia | [`0x97db1145…a9a9c`](https://sepolia.uniscan.xyz/tx/0x97db1145d967222447ed46368241dc031152f49c626dc9017782c6efe8dc9a9c) |
| 4. Bot trades the FeeReflex pool and pays **1.158%** | [`0xd9f6160a…60ecb`](https://sepolia.uniscan.xyz/tx/0xd9f6160a4e5c87289734e9a0c39f998269381dc73945f000f3c68975abd60ecb) |
| 5. Bot trades the plain pool and pays **0.30%** | [`0xce7da208…a47ad`](https://sepolia.uniscan.xyz/tx/0xce7da208df6aff36829e127301ee8211a0baac0aad9462aa79c54cd8312a47ad) |

## Check it yourself

You need [Foundry](https://getfoundry.sh) and Node 23.6 or newer. Nothing here needs a wallet or a key.

```bash
git clone --recursive https://github.com/parthpawar1117/feereflex && cd feereflex
forge test --no-dynamic-test-linking                      # 60 contract tests

cd bench && npm ci
node --test replay/model.test.ts lib/stats.test.ts        # 20 analysis tests
node verify-results.ts ../results/live-2026-11-15T14-03-05-394Z.json   # re-fetch all 70 loop transactions
node mutation-test.ts                                     # optional, about 30 minutes: break each guard
```

To rerun the mainnet replay from raw swaps, follow the commands in
[its README](results/mainnet-replay/README.md#run-it-again). The download takes about 15 minutes.

To deploy your own copy, put a throwaway testnet key in `.env` (template: `.env.example`), then run
`./script/deploy-all.sh` and `./script/verify.sh`. [Lesson 6](docs/learn/06-deploy.md) explains each step and how to
rehearse on local forks first.

## What doesn't work yet

- **Bots on the real pools we tested are usually faster than the loop,** and then they pay the normal fee.
- **We haven't found a market where 2 seconds is enough.** Slower ones may exist. We tested two pools for one week.
- **Ordinary traders can pay more.** Someone trading in the same direction as the bots during a warning pays the higher
  fee, at most 5% and for at most 60 seconds. In the 0.05% replay that added up to $33 in the week.
- **Swap spam can drain the reactive contract.** Every swap on our pool runs a paid `react()`. When the money runs out,
  the pool becomes an ordinary 0.30% pool ([finding F1](docs/SECURITY.md)).
- **A thin lead pool can be manipulated.** Gaps above 10% are ignored, which limits the damage but also lets an attacker
  switch the protection off. Real use needs a deep lead pool, or several.
- **Testnet only, not audited,** and one wallet owns the contracts.
- **14 loops is a small sample.** We stopped when testnet funds ran low. An earlier 24-loop run had a bug in our
  benchmark; we kept it and [explain it](docs/RESULTS.md#3-superseded-live-benchmark-v1-24-loops-1349-utc).

## Built during the buildathon

The git history starts on 15 November 2026, inside the event window of 5 November to 5 December. The contracts,
benchmark and analysis are ours. They depend on Uniswap v4, Reactive's `reactive-lib-omni`, Foundry and viem.

## Repository map

| Path | What |
|---|---|
| `src/`, `test/`, `script/` | contracts, tests against a real v4 PoolManager, deploy scripts |
| `bench/` | live benchmark, on-chain checks, and the mainnet replay in `bench/replay/` |
| `results/` | raw data with every transaction hash, summaries and audits |
| `site/` | source of the [live demo](https://feereflex.vercel.app); also opens by double-clicking `index.html` |
| `docs/` | [Results](docs/RESULTS.md) · [Architecture](docs/ARCHITECTURE.md) · [Reactive](docs/REACTIVE.md) · [Security](docs/SECURITY.md) · [Judge Q&A](docs/JUDGE-QA.md) · [Lessons](docs/learn/README.md) |

## License

MIT
