# Evaluation plan: is a 2-second loop fast enough in the real market?

Written and committed on 2026-12-03, **before** any result of this study was computed. The git
history is the proof: this file comes before the replay code and before any file in
`results/mainnet-replay/`. Changes after this commit go in the log at the end, with a reason.

## Why

Our live benchmark (`docs/RESULTS.md`) uses our own testnet pools and our own arbitrage bot. It shows
the mechanism works. It can't show whether real arbitrage is slow enough for a 2 s loop to matter.
This study replays real mainnet trades to answer that.

## Questions

1. How much do LPs in a real Unichain pool lose to trades against a stale price?
2. How long after the price gap opens do those trades arrive?
3. How much of that loss could FeeReflex have charged back, at the loop latency we measured live?

## Data (fixed in advance)

| Item | Value |
|---|---|
| Window | 2026-11-26 00:00:00 UTC to 2026-12-03 00:00:00 UTC, seven full days |
| Warm-up | the hour before the window, used only to set starting prices |
| Guarded role | Uniswap v4 ETH/USDC 0.05% on Unichain (130), PoolManager `0x1F98400000000000000000000000000000000004`, PoolId `0x3258f413c7a88cda2fa8709a589d221a80f6574f63df5a5b6774485d8acc39d9` |
| Lead role | Uniswap v3 WETH/USDC 0.05% on Base (8453), `0xd0b53D9277642d899DF5C87A3966A349A798F224` |
| Source | `Swap` events from public RPC nodes |

Both pools hold the same pair in the same token order and charge the same fee. Every swap in the
window is used. None is removed for being an outlier, a sandwich or unprofitable.

**Already seen when this was written:** the number of swaps in a few windows of 500 to 2,000 blocks,
to check that the data is available. No price gap, delay or profit had been computed.

**Clocks.** Base produces a block every 200 ms, so a Base swap is timed from its block number. The
anchor is checked against `timestampMs` at the start of each day. Unichain timestamps have 1 s
resolution.

## Definitions

- **Gap:** the difference between the Unichain pool's price and the latest Base price, in basis points.
- **Stale-price trade:** a Unichain swap that moves the pool toward the Base price, when the gap just
  before it was larger than the pool's 5 bps fee.
- **LP loss** of such a trade: what the trader received minus what they paid, pool fee included,
  valued at the Base price at that moment. Trades with no profit count as zero loss.
- **Delay:** the time from when the gap last rose above 5 bps in that direction to the trade.
- **Cause:** whether the gap was opened by a Base swap (the case FeeReflex is built for) or by a
  Unichain swap. Both are reported. The delay analysis uses only gaps opened on Base.

## Replay of FeeReflex

The replay applies the decision rule in `FeeReflexReactive._maybePush` and the fee rule in
`FeeReflexHook.quoteFee`, including their integer rounding. A reference becomes usable a fixed
latency after the Base swap that caused it.

| Setting | Primary: scaled to this pool | Secondary: deployed thresholds |
|---|---|---|
| Base fee | 5 bps | 5 bps |
| Trigger gap | 5 bps (equal to the base fee, as in our deployment) | 30 bps |
| Minimum gap | 2 bps | 10 bps |
| Resend drift | 2 bps | 10 bps |
| Capture, maximum fee, trusted gap, lifetime, refresh | 60%, 5%, 10%, 60 s, 20 s | same |

Our testnet pool charges 30 bps and this real pool charges 5 bps, so the primary setting scales the
thresholds with the fee. Nothing is tuned on this data.

**Latency:** 2 s is primary (our live median by chain time). We also report 1 s, 4 s (our live p95)
and 7 s (about the block time before Omni).

**LP saving** of a trade is the extra fee FeeReflex would have charged, limited to that trade's
profit. If the extra fee is larger than the profit, the trader would not have traded, so the saving
is the loss avoided.

## Reported numbers

1. Total LP loss in USD, and as a share of the pool's volume.
2. Median delay, and the **share of LP loss that arrives later than 2 s** after the gap opened
   (headline number).
3. Share of total LP loss recovered at each latency, for both settings.
4. References pushed per day, because each one costs a callback.
5. Every number split by day.

**Uncertainty:** 95% intervals from a bootstrap over whole hours (168 blocks, 10,000 resamples,
seed 20261203), because trades within an hour are not independent.

**Clock check:** number 2 is repeated with the Unichain clock shifted by −1 s and +1 s.

## What we will say, decided now

| Result for the headline number | Claim |
|---|---|
| Interval entirely above 50% | A 2 s loop is fast enough for most of the stale-price loss in this pool |
| Interval entirely below 50% | It is not; most of the loss arrives before a 2 s loop can act |
| Interval includes 50% | Inconclusive for this pool and week |

We publish the result whichever row applies.

## Known limits

- One pair, one week, two pools. It does not generalise on its own.
- Traders would change behaviour if the fee changed. The replay holds their trades fixed.
- The true price is often set on centralised exchanges. Base is a proxy, and can itself be stale.
- A trade that looks like arbitrage may be an ordinary trade in the same direction.
- The live latency comes from testnets. Mainnet latency may differ.

The confidence intervals we add to the 14 existing testnet loops are **not** covered by this plan.
Those loops were recorded earlier, so that analysis is after the fact and will be labelled that way.

## Change log

- **2026-12-03, before any result was computed:** added one measure, the extra fees paid by trades
  that took nothing from LPs. It shows the cost to ordinary traders, which the original list left out.
