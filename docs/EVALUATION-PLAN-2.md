# Evaluation plan 2: the 0.30% pool

Written and committed on 2026-12-03, **after** the first study and **before** downloading or looking at
any data from this pool. The first study ([plan](EVALUATION-PLAN.md),
[result](../results/mainnet-replay/README.md)) found that a 2 s loop is too slow for an active 0.05% pool.

## Why a second pool

Our testnet pool charges 0.30%, so this pool is the closest real match and our deployed settings apply
unchanged. Arbitrage needs a gap above 0.30% here, so it may arrive at a different speed. We don't know
in which direction.

**This choice was made after a negative result.** Looking at more pools until one gives a good answer
would be misleading, so:
- both studies are published side by side, whatever this one shows;
- this is the only follow-up pool. If we ever test another, we will say how many we tried.

## What stays the same

The window (2026-11-26 to 2026-12-03 UTC), warm-up, lead pool on Base, definitions, replay rules, latencies
(1, 2, 4 and 7 s), bootstrap, seed, clock check and known limits all come from the first plan. So does the
wording of the three possible claims. It is the same week, so the market moves are the same and
this is not an independent week of evidence.

## What changes

| Item | Value |
|---|---|
| Pool | Uniswap v4 ETH/USDC 0.30% on Unichain, tick spacing 60, no hook, PoolId `0x25939956ef14a098d95051d86c75890cfd623a9eeba055e46d8dd9135980b37c` |
| Pool fee in the definitions | 30 bps instead of 5 bps |
| Settings | exactly as deployed: base fee 30 bps, trigger 30, minimum gap 10, resend drift 10, capture 60%, maximum 5%, trusted gap 10%, lifetime 60 s, refresh 20 s. One setting only, nothing scaled |

## Reported numbers

1. **Headline, same as before:** the share of Base-opened LP loss that arrives later than 2 s.
2. **Share of Base-opened LP loss recovered by a 2 s loop.** The first study reported only the share of all
   loss, which hid that most of the recovery came from backruns of Unichain trades.
3. Total LP loss, and the split by cause: opened on Base, opened on Unichain and corrected in the same
   block, opened on Unichain and corrected later.
4. Median delay, references per day, extra fees paid by trades that took nothing from LPs.

## Too little data

If fewer than **30** losing trades come from gaps opened on Base, we report the numbers but make no claim
about speed, whatever the interval says.

## Change log

None yet.
