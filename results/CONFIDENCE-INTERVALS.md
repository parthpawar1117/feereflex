# Confidence intervals for the testnet run

Source: `live-2026-11-15T14-03-05-394Z.json` (14 loops). Made by `bench/intervals.ts`.

**This analysis is after the fact.** The loops were recorded on 2026-11-15 and their results were known
before these intervals were chosen. It is not part of the plan in `docs/EVALUATION-PLAN.md`.

| Measure | Result | 95% interval | Method |
|---|---|---|---|
| Loops delivered | 14/14 | 76.8% to 100.0% | exact (Clopper-Pearson) |
| Median full loop, chain time | 2 s | 2 to 3 s | ordered values, 98.7% coverage |
| Median full loop, wall clock | 3656 ms | 3115 to 4260 ms | ordered values, 98.7% coverage |
| Arbitrage charged the higher fee, sent 0 to 2 s after the move | 6/6 | 54.1% to 100.0% | exact (Clopper-Pearson) |
| Arbitrage charged the higher fee, sent 4 s or more after the move | 8/8 | 63.1% to 100.0% | exact (Clopper-Pearson) |
| LP loss avoided, all loops | 85.9% | 79.1% to 92.9% | bootstrap over loops |

## How to read this

- **14 out of 14 does not mean 100% reliable.** The data is also consistent with a true delivery rate
  as low as 76.8%.
- **The p95 we quote elsewhere is the slowest of 14 loops.** A sample this small can't give a useful
  interval for a 95th percentile, so treat it as "the worst we saw".
- **The overall LP figure depends on the delays we chose.** The benchmark bot waited 0, 2, 4, 6 or 10 s.
  A different mix would give a different average. The interval covers repeating this mix, not real markets.
- **When the trade came 4 s or more after the move**, the loss avoided was 74.9% to 75.7% in every one of
  the 8 loops. It is this steady because the fee formula sets it, so more loops would add little.
- All of it comes from one session on testnets, with our own pools and our own bot.
