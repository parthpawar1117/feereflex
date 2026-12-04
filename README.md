<a href="https://youtu.be/bIvXW9tzHtY"><img src="docs/images/video.jpg" alt="Watch the 2:33 demo video. FeeReflex: Bots win the race. They still pay." width="100%"></a>

# FeeReflex

> On 1 December 2026 at 22:37 UTC, the ETH price moved on Base. The same pair on Unichain still offered the old
> price. About 1.4 seconds later [one trade](https://uniscan.xyz/tx/0x8bd03e25718546f56bb06c0402035b76841de687b55b632250784d21442a5b96)
> took $9.84 from the people who funded that pool. The pool charged it the usual 0.05%.

**You can't outrun that bot. So we stopped trying.** FeeReflex is a Uniswap v4 pool that lets the bot win the race and
charges it afterwards. It keeps 0.10% of every swap for 6 seconds. When Reactive Omni delivers the real price, a swap that
used the old one pays the LPs out of that 0.10%. Everyone else gets it back.

### [▶ Watch the video (2:33)](https://youtu.be/bIvXW9tzHtY) &nbsp;·&nbsp; [Open the live demo](https://feereflex.vercel.app) &nbsp;·&nbsp; [Check it yourself](#check-it-yourself) &nbsp;·&nbsp; [Contracts](#deployed-contracts)

Reactive Omni Buildathon, track **Every Second Counts**. Base Sepolia → Reactive Lasna → Unichain Sepolia.

![2.1 s median full loop, 60 of 60 arrived. 25 of 25 early trades by our own fast bot charged. 69% of the loss recovered in a replay, 4% without the hold. 30 of 31 ordinary traders got everything back.](docs/images/numbers.svg)

## Why this is different

- **A faster warning can't fix this.** In the real pool we studied, the median losing trade came 0.4 s after the Base move. Our
  loop takes 2.1 s. Our first version only warned the pool, and recovered about 2%. FeeReflex doesn't need to be first. It needs
  to arrive within 6 seconds, and all 59 loops we timed did.
- **Reactive Omni is what makes it work.** With a 2 s loop the design recovers **69%** of the loss. With an 8 s loop it recovers
  **8%**. In the replay: same design, same trades, only the loop time changes.
- **We tested it on real trades, with the rules fixed first.** We committed the plan, then downloaded a week with 90,990 real
  swaps, then ran the test once.

### The two hardest questions

**"Isn't the hold Hikae's idea?"** Yes, [Hikae](https://github.com/danelerr/hikae) had it first, and holds 1%. The open question was how
little you can hold and still make bots pay. Our answer is **0.10%**: on a $10,000 swap, that is $10 waiting for 6 seconds instead
of $100. We chose that size on one week of real trades and tested it on another, where 99.5% of the trades that took nothing from
LPs got everything back. The smaller hold has a price: it recovers less from very large moves.

**"Didn't you only catch your own bot?"** Live, yes, and we built it to beat us. It signs its trades in advance and sends them the
moment it sees the Base swap. It beat our warning in 25 of 25 loops, and lost its whole held share in all 25. The replay is the
other half: it uses the trades that real bots made on Unichain mainnet that week. It can't show how they would adapt.

## Watch a bot win and still pay

A real testnet run, from the [demo](https://feereflex.vercel.app/#race). The bot trades before the price arrives. Its 0.10%
is still in the ring when the price lands, so it pays. Every step has [a transaction](#one-full-loop-on-chain).

<a href="https://feereflex.vercel.app/#race"><img src="docs/images/race.webp" alt="Animation of run 4: the price moves on Base, the bot trades first, Reactive delivers the price, and the bot loses its 0.10%" width="100%"></a>

<a href="https://feereflex.vercel.app/#speed"><img src="docs/images/site-speed.jpg" alt="Site section: 2.1 s from Base to our hook, with one bar for each timed loop below the 6 s line" width="49%"></a>
<a href="https://feereflex.vercel.app/#cliff"><img src="docs/images/site-cliff.jpg" alt="Site section: if the loop takes 8 s, only 8% of the loss is recovered" width="49%"></a>

## The results in four graphs

### How fast is the full loop?

![Dot plot of 59 timed loops between 1.3 and 3.9 s, all before the 6 s hold ends](docs/images/loops.svg)

60 loops on 3 December 2026 and **60 arrived**. One has no time, because our script missed the moment. The true median is
between 1.9 and 2.4 s (96% interval).

<details>
<summary><b>Every leg of the loop, and why we report the slower number</b></summary>

| Base swap → … | Median | 95th percentile | Fastest | Slowest |
|---|---|---|---|---|
| Lasna's public node shows our contract's decision | 985 ms | 1,755 ms | 430 ms | 2,042 ms |
| **our hook on Unichain knows the new price** | **2,132 ms** | **2,953 ms** | 1,320 ms | 3,941 ms |
| the block with the callback is final on Unichain | 3,359 ms | 4,324 ms | 2,351 ms | 4,530 ms |
| the same loop by block times (1 s steps) | 1,800 ms | 2,600 ms | 1,000 ms | 2,800 ms |

We time every step on one clock, from the moment we saw the Base swap, and report the second line. Unichain's blocks appear
more than a second after the time they carry, so block times hide part of the wait.
[Method, limits and raw data](results/latency/README.md).

</details>

### Why it needs Reactive Omni

![Line chart: with the hold, about 70% is recovered up to a 6 s loop, then 33% at 7 s and 8% at 8 s. Without the hold it is 4% at 2 s](docs/images/cliff.svg)

After 6 seconds the hold ends before the price arrives. A slower network would have to hold every trader's money longer.
Reactive Omni has been on mainnet since 28 October 2026 and cut blocks from about 7 seconds to about 1.

<details>
<summary><b>The numbers behind the curve</b></summary>

| Full loop | 1 s | **2 s (ours)** | 4 s | 6 s | 7 s | 8 s | 10 s |
|---|---|---|---|---|---|---|---|
| **With the 0.10% hold** | 72% | **69%** | 69% | 70% | 33% | **8%** | 7% |
| Same fee, no hold | 32% | 4% | 3% | 3% | 4% | 5% | 7% |

Same week of real trades, with Unichain's clock corrected by 1 s. We made this after the planned test below, so treat it as
[extra analysis](results/late-settlement/speed.json).

</details>

### Does it work against a bot that wins the race?

![Bar chart of the bot's profit compared with a plain pool: plain 100%, our pool with the hold still open 76%, fast bot after the hold 25%, slower bot 15%](docs/images/bot.svg)

**Yes, for moves of 0.60%.** Our own bot signed its trades in advance and sent them the moment it saw the Base swap. It
traded first in 25 of 25 loops and lost its whole held share in all 25.

<details>
<summary><b>All 31 live loops, and the trader who was charged by mistake</b></summary>

| 31 live loops | Bot signs in advance | Bot reacts after seeing the move |
|---|---|---|
| Loops | 25 | 6 |
| Traded before the warning | 25 of 25 | 0 of 6 |
| Charged | 25 of 25 lost the whole held share | 6 of 6 paid the higher fee at once |
| Profit the bot kept, compared with the plain pool | 25% (median) | 15% (median) |

Ordinary traders got everything back in 30 of the 31 loops. In 10 of those loops we made it hard: the trader swapped about
a second before the move. One of them had swapped 0.8 s before it and lost the 0.10%. Unichain's clock isn't exact enough
to tell that trader from a fast bot. The dot far to the right in the graph is the first of those 10 loops. It started with the
pools already 0.47% apart, so the bot made more. [Every loop, with links](results/late-settlement/LIVE.md).

</details>

### Does it work against real bots?

![Bar chart of recovered loss on two real pools. 0.05% pool: 6.7% without the hold, 69.2% with it and the clock corrected, 75.9% as planned. 0.30% pool: 4.3%, 57.6% and 67.1%](docs/images/replay.svg)

**In a replay, yes.** We chose the settings on one week of real trades and committed the rules
([plan 3](docs/EVALUATION-PLAN-3.md), commit [`03f44ca`](https://github.com/parthpawar1117/feereflex/commit/03f44ca)).
Only then did we download another week and run the test once. Expect the clock-corrected bar in practice.

<details>
<summary><b>Volumes, losses, intervals and the cost to other traders</b></summary>

| Real Unichain pool, 19 to 25 November 2026, 2 s loop | 0.05% ETH/USDC | 0.30% ETH/USDC |
|---|---|---|
| Volume | $12.74 million | $30,282 |
| LP loss opened by Base moves | $188.93 | $2.77 |
| Recovered without the hold | 6.7% (2.1% to 14.5%) | 4.3% (2.1% to 6.0%) |
| **Recovered with the hold, as planned** | **75.9%** (72.5% to 78.6%) | **67.1%** (61.7% to 70.6%) |
| **With Unichain's clock corrected by 1 s** | **69.2%** (67.5% to 70.6%) | **57.6%** (53.0% to 60.8%) |
| Trades that took nothing from LPs and got it all back | 99.5% | 95.1% |

We measured the clock error after the planned run. The cost to other traders in the 0.05% pool was $82 in the week, or
0.06 bps of the volume. [Full results](results/late-settlement/README.md).

</details>

## How it compares

At least four other entries in this track protect LPs in a similar way. This is from their READMEs on 5 December 2026.

| | Bot that trades first | Share held | Test on real trades | Full loop, as they report it | Better than us at |
|---|---|---|---|---|---|
| **FeeReflex** | ✅ **pays later** | **0.10%** | ✅ **planned first** | **2.1 s on one clock**, 1.8 s by block times, 60 of 60 | |
| [Hikae](https://github.com/danelerr/hikae) | ✅ pays later | 1% | none found | 1.6 s, 10 of 10 | **Had the hold idea first.** Can charge larger moves |
| [Lagless](https://github.com/thesithunyein/lagless) | ❌ pays the base fee | no hold | none found | 2 s, 39 of 39 | Keeps the fee up until prices match |
| [Tremor](https://github.com/Mhiah/Tremor) | ❌ pays the base fee | no hold | none found | 3 s, 19 moves | Two price sources, and a live demo anyone can trigger |
| [Parallax](https://github.com/Akinbola247/parallax-reactive) | ❌ pays the base fee | no hold | none found | 1.8 s by block times, 40 loops | Wallet demo, and a page for every loop |

The three with ❌ say so themselves. **All of us use the same network, so nobody's loop is really faster.** The times differ
because they are measured differently.

### Our own first version failed

| | Version 1: raise the fee when the price arrives | Version 2: hold 0.10% for 6 s |
|---|---|---|
| Bot that trades first | pays nothing extra | **pays from the hold** |
| Recovered in a replay of the real 0.05% pool, 2 s loop | about 2% | **69%** (a different week) |

The median losing trade came 0.4 s after the Base move, so no warning could win that race. We
[published the failure](docs/RESULTS.md), and then changed the design.

## What it does

```mermaid
sequenceDiagram
    participant B as Base Sepolia<br/>lead v4 pool
    participant R as Reactive Lasna<br/>FeeReflexHoldReactive
    participant U as Unichain Sepolia<br/>v4 pool + hook
    participant A as Fast bot
    B->>R: Swap event (price moved)
    A->>U: trade at the old price, pays 0.30%
    Note over U: keeps 0.10% for 6 s
    R->>U: callback: the new Base price
    Note over U: the bot used an old price:<br/>its 0.10% goes to the LPs
    Note over U: an ordinary trader:<br/>0.10% refunded
```

1. Someone swaps on our Unichain pool. 0.10% of the swap stays in the hook for 6 seconds.
2. The price moves on Base. Our reactive contract on Lasna decides if the move is worth sending.
3. Reactive delivers the Base price to the hook. From now on, a swap that uses the old price pays more at once.
4. After the 6 seconds, the hook looks at each swap again. If a Base price that already existed at the time of the swap
   would have set a higher fee, the hook takes the difference out of the 0.10% for the LPs. It refunds the rest.

**There is no server, bot or price key of ours in between.** The refund happens inside the next swap or warning, and anyone
can trigger it. Nobody can change the settings, not even us. If Reactive stops, every hold is refunded and the pool is an
ordinary 0.30% pool. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Who it's for

People who put money in a pool and don't watch it, when the price of their pair is set somewhere else first.

| The problem in numbers | |
|---|---|
| **$189** | lost to price moves on Base in one week, by the LPs of one pool with $12.74 million of volume ([our replay](results/late-settlement/README.md)) |
| **Often more than the fees** | in many of the largest Uniswap pools, LPs lose more to this than they earn ([Fritsch and Canidio, 2024](https://arxiv.org/abs/2404.05803)). Researchers call it loss-versus-rebalancing, or LVR ([Milionis et al., 2022](https://arxiv.org/abs/2208.06046)) |
| **On Uniswap's list** | its [November 2025 plan](https://blog.uniswap.org/unification) includes "LVR-reducing hooks to capture more value for LPs and the protocol" |

### Three people it changes something for

| | Today | With FeeReflex |
|---|---|---|
| **Someone who put ETH and USDC in a pool and went to work.** The price moves on Base at 22:37 | A bot takes the difference 1.4 s later and pays the usual fee. They can't react in time | The bot's 0.10% is still in the hook when the Base price arrives. It goes to the LPs |
| **Someone who swaps $200 in the same pool** | They pay the pool fee | They pay the pool fee, and 20 cents more come back after about 6 s. 30 of 31 live traders got all of it back |
| **A team that opens a pool on a smaller chain** | A warning service must beat the bots. Ours had to beat 0.4 s and recovered about 2% | The price may arrive up to 6 s late. No server or price key to run, and no settings to manage |

### Does it pay for its own warnings?

**By our estimate, yes, if the pool isn't very small.** This is one week of the 0.05% pool in our replay:

| Recovered for LPs | Cost of 26,350 warnings | Break-even |
|---|---|---|
| **$143** of $189 | **about $24** | a pool with about a sixth of its liquidity |

The gas comes from our testnet loops and the prices from the mainnets. Traders also pay about $25 a week in extra gas.
[What we measured and what we assumed](results/late-settlement/README.md#what-the-warnings-cost).

**No real users yet.** We built it for this buildathon. The evidence is live testnet loops with our own pools and our own
bot, and a replay of real mainnet trades.

## What the track asks for

| The track asks for | Where it is |
|---|---|
| A working prototype on Unichain Sepolia, Base Sepolia, or both | Both. [Addresses](#deployed-contracts), [one full loop](#one-full-loop-on-chain), and [all 31 test loops](results/late-settlement/LIVE.md) with links |
| Latency measured across the full loop | [60 loops, every leg timed](results/latency/README.md), with the method, the spread and the raw data |
| Why the idea needs Reactive Omni | [The 6-second cliff](#why-it-needs-reactive-omni) |
| Reactive mainnet or Lasna, with Unichain Sepolia and/or Base Sepolia | Lasna (5318007), from Base Sepolia (84532) to Unichain Sepolia (1301) |

<details>
<summary><b>The four judging criteria, and where to look</b></summary>

| Criterion | What to look at |
|---|---|
| **Execution** | [One full loop](#one-full-loop-on-chain) on three chains. A script looks up every transaction again: 429 checks, 0 differences |
| **Integration** | The reactive contract decides when a price is worth sending: [`_maybePush`](src/FeeReflexHoldReactive.sol#L190). [Why it can't be removed](docs/REACTIVE.md) |
| **Usefulness** | [Who loses money](#who-its-for), and a [test on real trades](#does-it-work-against-real-bots) that we planned before we saw the data |
| **Craft** | 130 contract tests, [69 of 69 broken safety guards caught](#do-the-tests-catch-a-broken-guard), [verified source](#deployed-contracts), [threat model](docs/SECURITY.md) |

</details>

### Do the tests catch a broken guard?

| Contract tests | Safety guards broken on purpose | Caught | On-chain facts looked up again | Differences |
|---|---|---|---|---|
| **130** | 69 | **69** | 429 | **0** |

We break one guard at a time, such as "only Reactive's proxy can deliver a price", and run every contract test each time
([results](results/MUTATION-TEST.md)). The first run on the current version caught 64, so we added 5 tests. We chose the
list by hand, so it isn't every possible bug.

## How it uses Reactive Omni

| Job | Code |
|---|---|
| Subscribe to the Base pool, our own pool and our hook | [`FeeReflexHoldReactive.sol#L116`](src/FeeReflexHoldReactive.sol#L116) |
| Keep both prices and decide if a move is worth a paid callback | [`_maybePush`](src/FeeReflexHoldReactive.sol#L190) |
| Still send the price when the bot's trade is seen before the Base move, because logs of two chains arrive in any order | [`_rememberPrice`](src/FeeReflexHoldReactive.sol#L172) |
| Ask for the callback | [`requestCallbackV_1_0`](src/FeeReflexHoldReactive.sol#L235) |
| Check the proxy and the injected sender on Unichain, then save the price | [`setReference`](src/FeeReflexHoldHook.sol#L221) |
| Charge a swap after it happened | [`_lateFee`](src/FeeReflexHoldHook.sol#L442) |
| Pay LPs only inside Reactive's callback, so a bot can't add liquidity and collect its own late fee in one transaction | [`_payLPs`](src/FeeReflexHoldHook.sol#L462) |

**Notes for the Reactive team.** Four requests, each from a problem we hit ([details](docs/REACTIVE.md#feature-requests)):
1. A minimum interval on subscriptions, so spam can't drain a contract's REACT.
2. The origin block's timestamp in `LogRecord`. We had to calculate it from Base's fixed 200 ms blocks.
3. One ID that links the origin, the reaction and the callback.
4. An official local relay for rehearsing on forks.

## Deployed contracts

Source verified on Sourcify (exact match).

| Contract | Chain | Address |
|---|---|---|
| FeeReflexHoldReactive | Reactive Lasna (5318007) | [`0x88aA0E9F2DDd698B0361f1d98d250285aB8167Aa`](https://lasna.reactscan.net/address/0x88aA0E9F2DDd698B0361f1d98d250285aB8167Aa) |
| FeeReflexHoldHook | Unichain Sepolia (1301) | [`0xFFB7f19b5cC66fF8DcE89451C285C6Efe4F220C4`](https://sepolia.uniscan.xyz/address/0xFFB7f19b5cC66fF8DcE89451C285C6Efe4F220C4) |
| FeeReflex pool (PoolId) | Unichain Sepolia | `0x011f3555f2e76980767f34b5139377be46e92446613eb3e7d6ed9827c25eee32` |
| Plain pool for comparison (PoolId) | Unichain Sepolia | `0xd7748d1dc6412bf2ae03aa036b57ae18495a85a62bac2b6f16458520dbefa749` |
| Lead pool (PoolId) | Base Sepolia (84532) | `0xb6dabc6044bd5958446a7528d6788f45fa2640ca9f204ab69f04bb0bfef82daa` |

### One full loop on-chain

Run 4 of the demo. The bot traded 0.6 s after the Base move and the warning arrived after 1.6 s, by block times.

| Step | Transaction |
|---|---|
| 1. An ordinary trader swaps on our pool | [`0xc1f8b56d…4fddd`](https://sepolia.uniscan.xyz/tx/0xc1f8b56d4bf186b362b0ac7aff4abea95f62bb065dd405e04fd4c43f7964fddd) |
| 2. **The price moves on Base Sepolia** | [`0x58562af1…ca566`](https://sepolia.basescan.org/tx/0x58562af1b1cda873ceab7c32e43136c72cb8b8cfacb51b85160fdd770e8ca566) |
| 3. The bot trades our pool at the old price and pays 0.30% | [`0x6044f5dd…128fd`](https://sepolia.uniscan.xyz/tx/0x6044f5dda8ba52c366f59029d791791b7215a34dc4c5868149cdc30a361128fd) |
| 4. **Our contract decides on Lasna** | [`0x676005f8…7c71a`](https://lasna.reactscan.net/tx/0x676005f8bbc09de4ebb8cafca54bc0a2d483518c921c0c6721fd171313b7c71a) |
| 5. **Reactive delivers the Base price to our hook** | [`0xc551a252…a02a1`](https://sepolia.uniscan.xyz/tx/0xc551a252b3b9d9fabf41261e5c1e54c01274540357603c9accda4d96f80a02a1) |
| 6. The trader gets everything back, and the bot's 0.10% is taken | [`0x0e1093b0…a7e9c`](https://sepolia.uniscan.xyz/tx/0x0e1093b043f8c52228e440585152815776ab53c06e6a7dd76e962a8cc3ea7e9c) |
| 7. The next warning pays it to the LPs | [`0x08078380…b2c38`](https://sepolia.uniscan.xyz/tx/0x080783808439f3c241bd2e16d2ea0a27ece2d06f8db379ebba8c8d01fadb2c38) |

## Check it yourself

| You have | Look at |
|---|---|
| 2 minutes | [The video](https://youtu.be/bIvXW9tzHtY), with one real loop from start to end |
| 5 minutes | [The live demo](https://feereflex.vercel.app), no wallet needed, and the seven transactions [above](#one-full-loop-on-chain) |
| 10 minutes | The commands below: they run the tests and look up every live transaction again |
| A doubt | [Judge Q&A](docs/JUDGE-QA.md), [threat model](docs/SECURITY.md) and [what doesn't work yet](#what-doesnt-work-yet) |

You need [Foundry](https://getfoundry.sh) and Node 23.6 or newer. Nothing here needs a wallet or a key.

```bash
git clone --recursive https://github.com/parthpawar1117/feereflex && cd feereflex
forge test --no-dynamic-test-linking                      # 130 contract tests

cd bench && npm ci
node --test replay/model.test.ts lib/stats.test.ts lib/cost.test.ts        # 34 analysis tests
node report-hold.ts                                       # look up every live transaction again, about 5 minutes
node status-hold.ts                                       # is it still running?
node build-charts.ts                                      # draw the graphs above again from results/
node mutation-test.ts                                     # optional, hours: break each guard
```

To rerun the replay from raw trades, follow the commands in [its README](results/late-settlement/README.md#run-it-again).
To deploy your own copy, put a throwaway testnet key in `.env` (template: `.env.example`) and run
`./script/deploy-hold.sh`.

## What doesn't work yet

- **Large moves.** The hold is 0.10%, so a bot that beats the warning on a 2% move keeps most of its profit.
- **A few honest traders pay.** Someone who trades in the same direction within about a second of the move can lose the
  0.10%. That was 1 of 31 live, and 0.5% of the trades that took nothing from LPs in the 0.05% replay.
- **Every trader waits.** 0.10% of each swap comes back after about 6 s, and only when the next swap, the next warning or
  anyone's `settle` call triggers it. Our pool's swap used about 97,000 more gas than the plain one.
- **Real bots would adapt.** The replay keeps past trades as they were.
- **Very small pools can't pay for the warnings.** The break-even is about a sixth of the liquidity of the busy pool we
  studied, and it's [an estimate](#does-it-pay-for-its-own-warnings), not a mainnet test.
- **Swap spam can drain the reactive contract.** Then holds are refunded and the pool becomes an ordinary 0.30% pool
  ([finding F1](docs/SECURITY.md)).
- **A thin lead pool can be manipulated.** Real use needs a deep lead pool, or several.
- **Testnet only, not audited.**

## Built during the buildathon

The git history starts on 15 November 2026, inside the event window of 5 November to 5 December. The contracts,
benchmark and analysis are ours. They depend on Uniswap v4, Reactive's `reactive-lib-omni`, Foundry and viem.

## Repository map

| Path | What |
|---|---|
| `src/`, `test/`, `script/` | contracts, tests against a real v4 PoolManager, deploy scripts. `FeeReflexHold*` is the current version |
| `bench/` | live loops, latency timer, on-chain checks, and the mainnet replay in `bench/replay/` |
| `results/` | raw data with every transaction hash: [latency](results/latency/README.md), [live test](results/late-settlement/LIVE.md), [replay](results/late-settlement/README.md) |
| `site/` | source of the [live demo](https://feereflex.vercel.app); also opens by double-clicking `index.html` |
| `docs/` | [Results](docs/RESULTS.md) · [Architecture](docs/ARCHITECTURE.md) · [Reactive](docs/REACTIVE.md) · [Security](docs/SECURITY.md) · [Judge Q&A](docs/JUDGE-QA.md) · [Lessons](docs/learn/README.md) |

## License

MIT
