# Evaluation plan 3: charging the bot after it trades

Written and committed on 2026-12-04, **after** the first two studies and **before** downloading or looking at any trade from
the week it uses.

## Why

The first two studies ([0.05% pool](../results/mainnet-replay/README.md), [0.30% pool](../results/mainnet-replay-30bps/README.md))
found that real bots trade before a 2 s warning arrives. They pay the normal fee, so FeeReflex recovers almost nothing.

This plan tests a design change. Each swap leaves a small share of its output in the pool for a few seconds. When the Base
price arrives, a swap that used an older price pays the fee it skipped out of that share. The rest goes back to the trader.
**The idea of holding back part of a swap comes from [Hikae](https://github.com/danelerr/hikae)**, another entry in this
track, which holds 1%. Our question is how small the share can be.

## The rule

- Every swap is charged as before. It also leaves **0.10%** of its value for **6 seconds**.
- A warning counts for a swap if it lands during those 6 seconds and its price was made on Base no later than the swap.
- The **newest** price that counts decides. The fee it would have set is compared with the fee the swap paid.
- If it is higher, the difference goes to LPs, up to the 0.10%. Everything else is refunded.

## What we know already

We chose the 0.10% and the 6 seconds on the week of the first two studies (26 November to 2 December 2026), whose results we
had already seen. On that week the rule recovers 77.2% of the Base-opened loss in the 0.05% pool and 67.5% in the 0.30% pool
at a 2 s loop ([design.json](../results/late-settlement/design.json)). **That is how we designed it, not evidence that it
works.** The settings are now fixed. 6 seconds is our slowest testnet loop (4 s by chain time) plus a margin.

## The test

| Item | Value |
|---|---|
| Window | 2026-11-19 00:00:00 UTC to 2026-11-26 00:00:00 UTC, the seven days before the design week |
| Pools | the same two Unichain pools and the same lead pool on Base as before |
| Settings | 0.05% pool: the scaled settings of plan 1. 0.30% pool: the deployed settings. Nothing is tuned on this week |
| Warm-up, definitions, clocks, bootstrap, seed | the same as plan 1 |

## Reported numbers

1. **Headline:** the share of the Base-opened LP loss in the **0.05% pool** that is recovered at a 2 s loop with the hold.
2. The same for the 0.30% pool. If it has fewer than 30 losing trades opened on Base, we report it but make no claim.
3. Both again without the hold, on the same week.
4. Both at a 1 s and a 4 s loop, and at 2 s with the Unichain clock shifted by −1 s and +1 s.
5. The cost to others: what trades that took nothing from LPs paid extra, and how many of them got the whole share back.
6. The first study's question on this week: the share of Base-opened loss that arrives later than 2 s.

## What we will say, decided now

| Interval of the headline number | Claim |
|---|---|
| Entirely above 50% | In this replay, the hold recovers most of the loss from Base price moves, even though the bots trade first |
| Entirely below 50% | It does not recover most of it |
| Includes 50% | Inconclusive |

We publish the result whichever row applies. This is the only week we test it on. If we ever test another, we will say so.

## Known limits

- The limits of plan 1 apply. The main one: trades are held fixed. Real bots would adapt, for example by trading less, and
  traders might avoid a pool that holds back part of their swap.
- The two weeks are next to each other, so market conditions may be similar.
- The replay treats Base as the true price.
- A replay can't show that the contracts work. That needs the testnet loops.

## Change log

None yet.
