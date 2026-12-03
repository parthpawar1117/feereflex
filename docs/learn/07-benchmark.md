# Lesson 7: Benchmarking honestly

The hackathon brief asks for "latency numbers measured across the full loop, showing why the idea
needs Reactive Omni." This lesson explains what `bench/run.ts` measures, how, and what it can't.

## One loop

```
t0  shock swap on the Base lead pool (±2%, alternating up/down so prices don't drift away)
    └─ Reactive sees the Swap log, react() runs on Lasna, decides to push   (Lasna leg)
       └─ callback lands on Unichain: hook emits ReferenceSet                (full loop)
t0+d  a rational arbitrageur trades the guarded pool AND the identical control pool
      then keeps trading both until neither is profitable (clean-up rounds)
```

`d` (the arbitrageur's delay) is swept: `0, 1, 2, 3, 5, 8 s` by default, 4 loops each = 24 loops.
Delays are interleaved round-robin so each delay sees similar network conditions over time.

## Latency: three views, each with its limits

| Measure | How | Limit |
|---|---|---|
| Wall clock (ms) | time between *seeing* the origin receipt and *seeing* the hook's `ReferenceSet`, polling every 150 ms | includes polling delay: an upper bound |
| Chain timestamps (s) | callback block timestamp − origin block timestamp | 1-second resolution (Base packs 5 blocks into each second) |
| Lasna leg (s) | Lasna block of the `ReferencePushed` event − origin block | 1-second resolution |

We report all three rather than picking the flattering one. Receipts are polled directly
(`lib/env.ts receipt()`), because viem's default waiter waits for an extra block.

## LP savings: how "extraction" is computed

For every arbitrage swap we take the token deltas from the PoolManager's `Swap` event and value
them at the **true price** (the lead pool's post-shock price):

```
profit = amount0 × truePrice + amount1        (arbitrageur's perspective, token1 units)
```

What the arbitrageur gains is exactly what LPs lose (versus trading at the true price). Savings for
a delay bucket = `1 − Σ guarded extraction / Σ control extraction`.

The `Swap` event's sign convention is detected from data, not assumed: whoever sells token0 must pay
it, so the sign of `amount0` on a `zeroForOne` swap tells us whose perspective the event uses.

## Why the arbitrageur is "rational" and what it doesn't model

It trades exactly up to the point where the next unit costs more in fee than it earns
(`lib/math.ts arbPlan`), reading the fee it *expects* via `hook.quoteFee` just before sending. If
the reference lands between that read and its swap, it pays the higher fee on a trade sized for the
lower one: that's the real race, kept in the data.

Not modelled: arbitrageurs co-located with the sequencer, private orderflow, or bots that watch
Base directly and bid for Unichain's next block. Those are the fastest arbitrageurs, the ones the
delay sweep's left end represents. The [mainnet replay](../../results/mainnet-replay/README.md) covers them
with real trades instead.

## Rehearsal vs live

`bench/relay-sim.ts` stands in for Reactive Network on local forks so the whole pipeline can be
tested for free. Its latency is a configured delay, so **rehearsal latency proves nothing about
Reactive Omni**; rehearsal results are labelled as such in their summary. Only `--label live` runs
against the real networks count.

## Troubleshooting

| Symptom | Likely cause | Check |
|---|---|---|
| Every loop `NO CALLBACK` | hook not wired, or reactive contract out of lREACT, or hook has callback debt | `node status.ts` |
| Some loops `NO CALLBACK` | callback took longer than `--ref-timeout-ms` | raise it to 60000 and look at the Lasna explorer for the reactive contract |
| Swaps revert | wallet out of test tokens/ETH, or approvals missing | `status.ts`; deploy scripts approve the routers |
| RPC 429 errors | public RPC rate limits | set your own RPC URLs in `.env`, or raise `--poll-ms` |

## Check yourself

1. Why is the wall-clock latency an upper bound?
2. Why alternate the shock direction?
3. Why include clean-up rounds in "total" savings?

<details><summary>Answers</summary>

1. We only notice a receipt or event when we next poll; the true time is somewhere before that.
2. Repeated same-direction shocks would push prices far from the start, changing pool depth and
   gap sizes between loops; alternating keeps loops comparable.
3. An arbitrageur keeps trading while it's profitable. Counting only the first trade would hide value
   extracted later (the bug lesson 4 describes).
</details>
