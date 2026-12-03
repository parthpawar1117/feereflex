# Is a 2-second loop fast enough in the real market?

**For this pool, no.** Only **2.2%** (95% interval 1.1% to 3.8%) of the LP loss caused by Base price moves
arrived later than 2 s. The median losing trade arrived **0.4 s** after the gap opened.

We fixed the question, data and wording in [the evaluation plan](../../docs/EVALUATION-PLAN.md) before
computing anything. The plan says that an interval entirely below 50% means: "It is not; most of the loss
arrives before a 2 s loop can act."

**Data:** every swap from 26 November to 2 December 2026 in two real ETH/USDC 0.05% pools. The lead is
Uniswap v3 on Base (134,150 swaps) and the replayed pool is Uniswap v4 on Unichain (74,812 swaps). Both
counts include a one-hour warm-up.

We then tested one more pool, also with a plan committed first, and it was [negative too](../mainnet-replay-30bps/README.md).

## Planned results

| Measure | Result | 95% interval |
|---|---|---|
| Pool volume | $14.32 million | |
| LP loss to stale-price trades | $1,538, or 0.0107% of volume | 0.0047% to 0.0185% |
| Part of that loss where Base opened the gap | $271 | |
| Share of the Base-opened loss arriving later than 2 s | **2.2%** | 1.1% to 3.8% |
| Same, Unichain clock shifted by −1 s | 9.5% | 3.2% to 39.5% |
| Same, Unichain clock shifted by +1 s | 11.6% | 8.2% to 15.6% |
| Share of all LP loss recovered by a 2 s loop, thresholds scaled to this pool | 28.9% | 8.4% to 47.7% |
| Same, with the thresholds we deployed on testnet | 6.0% | 0.2% to 11.5% |
| References sent per day (scaled / deployed thresholds) | 1,233 / 20 | |
| Extra fees paid by trades that took nothing from LPs (scaled, whole week) | $33 | |

The conclusion is the same with the clock shifted either way. Other latencies and each day are in
[summary.json](summary.json), and the 50 largest losses with their transactions are in
[largest-losses.csv](largest-losses.csv).

**Don't read the 28.9% as protection from stale prices.** The next section shows where it comes from.

## Exploratory results

We chose this breakdown **after** seeing the result above. It can suggest ideas, but it doesn't prove them.
Source: [exploratory.json](exploratory.json).

| What opened the gap | Loss | Recovered at 0 s | 0.2 s | 0.4 s | 0.6 s | 1 s | 2 s |
|---|---|---|---|---|---|---|---|
| A price move on Base | $271 | 81.1% | 58.3% | 39.1% | 22.5% | 3.6% | **1.8%** |
| A trade on Unichain, corrected in the same block | $1,167 | 90.6% | 37.5% | 37.5% | 37.5% | 37.6% | 36.3% |
| A trade on Unichain, corrected in a later block | $100 | 91.7% | 90.2% | 89.0% | 87.9% | 83.4% | 16.0% |

- **The fee rule isn't the weak part; the delay is.** With no delay it would recover 81% of the Base-opened
  loss. In this pool the value is almost gone after 1 s.
- **Most of the 28.9% comes from backruns.** A large trade pushes the pool off price and a bot trades it
  back in the same block. A reference sent earlier is still live, so the hook charges the bot. LPs also
  earned from the first trade, so this isn't the stale-price loss FeeReflex was designed for.
- **A few trades dominate.** The largest one is $319 of the $1,538, which is why the intervals are wide.

## Limits

One pair, one week and one active pool. The replay holds trades fixed, treats Base as the true price and
uses a constant latency. The full list is in the plan.

## Run it again

```bash
cd bench
node replay/fetch.ts base && node replay/fetch.ts unichain   # public RPCs, no key, about 15 minutes
node --test replay/model.test.ts
node replay/analyze.ts                                       # planned results
node replay/explore.ts                                       # exploratory breakdown
```

`summary.json` stores a SHA-256 of each downloaded data set.
