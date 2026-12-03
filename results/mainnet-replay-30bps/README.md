# Second study: the 0.30% pool

**Also no.** **15.4%** (95% interval 8.3% to 25.2%) of the LP loss caused by Base price moves arrived later
than 2 s. The interval is entirely below 50%, so the claim fixed in [the plan](../../docs/EVALUATION-PLAN-2.md)
is that a 2 s loop is not fast enough in this pool.

We chose this pool after a [negative result](../mainnet-replay/README.md) in an active 0.05% pool. These are
the only two pools we have tested.

| Measure | 0.05% pool | 0.30% pool |
|---|---|---|
| Volume in the week | $14.32 million | $13,802 |
| Total LP loss | $1,538 | $1.54 |
| LP loss opened by Base moves | $271 | $1.30 |
| Losing trades opened by Base moves | 1,624 | 517 |
| Median delay of those trades | 0.4 s | 0.6 s |
| **Share of that loss later than 2 s** | **2.2%** (1.1% to 3.8%) | **15.4%** (8.3% to 25.2%) |
| Same, Unichain clock −1 s | 9.5% (3.2% to 39.5%) | 49.6% (9.9% to 80.9%) |
| Same, Unichain clock +1 s | 11.6% (8.2% to 15.6%) | 30.0% (21.0% to 39.6%) |
| Share of that loss recovered by a 2 s loop | 1.8% (0.8% to 2.9%), exploratory | 2.7% (1.3% to 4.6%), planned |
| References sent per day | 1,233 | 199 |

## What it means

- **Arbitrage was a little slower here, but not slow enough.** The median losing trade came after 0.6 s.
- **This result is less certain than the first.** With the Unichain clock shifted by −1 s, the interval
  includes 50%. Unichain timestamps have 1 s resolution, so a 1 s error is possible.
- **The pool is too small to matter in money.** It lost $1.54 in a week, far less than 199 callbacks a day
  would be worth paying for.

Source: [summary.json](summary.json), made by `bench/replay/analyze-30bps.ts`. To run it again:

```bash
cd bench
node replay/fetch.ts base && node replay/fetch.ts unichain-30bps
node replay/analyze-30bps.ts
```
