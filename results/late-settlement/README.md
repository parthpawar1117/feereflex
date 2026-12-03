# Charging the bot after it trades

**In this replay, the hold recovers most of the loss from Base price moves, even though the bots trade first.** It recovers
**75.9%** (95% interval 72.5% to 78.6%) in the 0.05% pool at a 2 s loop. Without the hold, the same loop recovers 6.7%.

The rule: each swap leaves 0.10% of its value in the pool for 6 seconds. When the Base price arrives, a swap that used an
older price pays the fee it skipped out of that share. The rest is refunded. The idea of holding back part of a swap comes
from [Hikae](https://github.com/danelerr/hikae), which holds 1%. Our question was how small the share can be.

We fixed the settings, the week and the wording of each possible claim in [plan 3](../../docs/EVALUATION-PLAN-3.md) before
downloading any trade from that week. We ran the analysis once.

## Planned results, 19 to 25 November 2026

| Measure | 0.05% pool | 0.30% pool |
|---|---|---|
| Volume in the week | $12.74 million | $30,282 |
| LP loss opened by Base moves | $188.93 | $2.77 |
| Median time until the losing trade | 0.4 s | 0.6 s |
| **Recovered at a 2 s loop, with the hold** | **75.9%** (72.5% to 78.6%) | **67.1%** (61.7% to 70.6%) |
| Recovered at a 2 s loop, without the hold | 6.7% (2.1% to 14.5%) | 4.3% (2.1% to 6.0%) |
| With the hold, 1 s loop | 75.9% (72.5% to 78.7%) | 67.1% (61.8% to 70.7%) |
| With the hold, 4 s loop | 76.2% (72.9% to 78.9%) | 67.0% (61.6% to 70.6%) |
| With the hold, Unichain clock −1 s | 82.9% (78.1% to 86.3%) | 61.5% (52.1% to 68.4%) |
| With the hold, Unichain clock +1 s | 69.2% (67.5% to 70.6%) | 57.6% (53.0% to 60.8%) |
| Share of the Base-opened loss later than 2 s | 4.5% (2.5% to 7.0%) | 31.1% (14.8% to 41.6%) |

**The number to expect in practice is closer to 69%.** After the planned run we measured how far each chain's clock is off
([bench/clock-lag.ts](../../bench/clock-lag.ts)). On mainnet, Unichain blocks appear 1.1 to 1.3 s later after their own
timestamp than Base blocks do, so a trade probably happens about a second later than its timestamp says. The plan's check that moves the Unichain
clock by +1 s is close to that: **69.2%** (67.5% to 70.6%) in the 0.05% pool and 57.6% in the 0.30% pool. Both are above
50%. It also means that the real delay of the bots is probably about a second longer than the 0.4 s above. The new hook allows for 1 s of this lag.

**What it costs others.** Trades that took nothing from LPs paid $81.84 extra in the 0.05% pool, which is 0.06 bps of the
volume. 99.5% of them got the whole share back. In the 0.30% pool it was $0.39 (0.13 bps), and 95.1% got it all back.

**Speed matters less now.** A loop of 1, 2 or 4 s recovers the same share, because the hold waits for the price. The loop
only has to finish before the 6 s are over.

## How the settings were chosen

On the [week of the first two studies](design.json), which we had already seen. That week gave 77.2% and 67.5%. It is a
design choice, not evidence.

## Limits

- **Trades are held fixed.** Real bots would adapt, and some traders may avoid a pool that holds back part of their swap
  for 6 seconds, even if it comes back.
- **It isn't cheap yet.** The scaled settings send 3,764 warnings a day in the 0.05% pool, for $189 of loss in a week.
- The two weeks are next to each other, and it is the same pair. The replay treats Base as the true price.
- This is a replay of the rule. It doesn't show that the contracts work.

## Run it again

```bash
cd bench
for c in base unichain unichain-30bps; do node replay/fetch.ts $c --week=2026-11-19; done
node --test replay/model.test.ts
node replay/analyze-hold.ts --week=2026-11-19
```

[summary.json](summary.json) has every number and a SHA-256 of each downloaded data set.
