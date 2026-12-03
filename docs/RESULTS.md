# Results

**The current version's results are in three places:**
- [Full-loop latency](../results/latency/README.md): 60 live loops, median 2.1 s, 95th percentile 3.0 s.
- [Live test against a bot that trades first](../results/late-settlement/LIVE.md): 31 loops, with every transaction.
- [Replay of real trades](../results/late-settlement/README.md): 69% of the Base-opened loss recovered in the 0.05% pool.

**The rest of this page is about the first version**, which only raises the fee when the warning arrives. Its numbers haven't
changed, and §7 is the reason we changed the design.

# Results of the first version

Every number below says which run it comes from. Runs are never mixed silently. **Testnet claims use
only the corrected live benchmark (§1). Claims about real markets use only the mainnet replays (§7).** Raw data, per-loop tx hashes and summaries live
in `results/`.

| Run | Where | Status | Used for |
|---|---|---|---|
| **Corrected live benchmark** `live-2026-11-15T14-03-05-394Z.json` | Base Sepolia → Lasna → Unichain Sepolia | **FINAL** | all live claims |
| Live benchmark v1 `superseded/live-2026-11-15T13-49-10-992Z.json` | same | **SUPERSEDED** | delivery count only (see §3) |
| First live loop `live-first-loop-…json` | same | valid, single loop | demo tx hashes, delivery count |
| Incomplete loop 14 (`INCOMPLETE-loop-14.md`) | same | not a measurement | delivery count only |
| Mainnet replays `mainnet-replay/`, `mainnet-replay-30bps/` | real past trades on Base and Unichain | planned before results, plus a labelled exploratory part | whether 2 s is fast enough (§7) |
| Foundry economic test `test_LPsKeepMoreOfTheGap` | local real v4 PoolManager | deterministic | model check |
| Fork rehearsals `rehearsal-*-sim` | local forks + **simulated** Reactive timing | **simulation** | pipeline check, "why Omni" illustration |

## 1. Corrected live benchmark (FINAL)

2026-11-15, 14:03–14:13 UTC. Contracts: the deployed, Sourcify-verified (exact match) source in
`src/` (the result file's `commit` field shows `e5246f7`, the last commit at run time; the deployed
source is that plus this stage's uncommitted changes). 2% price shock on Base
per loop, alternating direction; a rational arbitrageur then trades both Unichain pools after a set
delay and keeps trading until unprofitable. Stopped after 14 loops by choice (testnet funds), not by
a failure.

**Loop accounting.** 14 complete loops · 0 failed · 0 with a reverted first arbitrage · 72 clean-up
swaps, 0 reverted · 1 incomplete loop (14) excluded and documented separately.

Loops are numbered from 0, as in the result file: the complete loops are **0–13**; "loop 14" is the
15th loop started, stopped after its shock and callback and before its arbitrage.

**How the transaction counts fit together:**

| Set | Count | Composition |
|---|---|---|
| Recorded per loop by the benchmark | 70 | 14 loops × 5 (Base shock, Lasna `react()`, Unichain callback, first arbitrage on guarded, first arbitrage on control) |
| Clean-up swaps (recorded as profit + round count, not hashes) | 72 | all on the guarded pool: 8 loops × 9 rounds; 0 on control |
| Swaps recovered from PoolManager logs by the audit | 100 | 28 first arbitrages (also in the 70) + the 72 clean-up swaps |
| Distinct transactions behind the final results | 142 | 70 + 72; every one checked on-chain (receipts or logs) |

**On-chain verification.**
- 70 recorded transactions (5 per loop) re-fetched from all three chains: all `success`, blocks and
  target contracts match (`bench/verify-results.ts`).
- All 14 callbacks were sent by Reactive's deliverer `0xf7e866d7…1ddb`, not by the benchmark wallet.
- Independent savings audit (`bench/audit-savings.ts`, `results/AUDIT-live-corrected-final.md`):
  every swap on both pools in each loop's window recovered from PoolManager logs, **100 swaps, all
  from the benchmark wallet, 0 from anyone else**; chain-derived extraction equals the recorded
  extraction **to the wei in 14/14 loops**. All 100 swap hashes: `results/AUDIT-live-corrected-final-swaps.csv`.

### Latency: Base swap → hook holds the new reference on Unichain

| Measure | n | min | p50 | p95 | max |
|---|---|---|---|---|---|
| Wall clock, receipt seen → callback seen (ms, upper bound: 250 ms polling) | 14 | 2,029 | **3,656** | 4,618 | 4,618 |
| Chain timestamps, origin block → callback block (s, 1 s resolution) | 14 | 1 | **2** | 4 | 4 |
| Origin block → Lasna `react()` block (s) | 14 | −1 | −1 | 1 | 1 |

The Lasna leg shows −1 to +1 s: the two chains' 1-second timestamps come from different sequencers,
so this leg is "within about one second". It is not reported as a precise figure.

### LP savings vs arbitrageur speed

Extraction = arbitrageur profit valued at the lead pool's post-shock price = what LPs lose. Amounts
in test-token units. "Delay" = when the bot *sends* after seeing the Base receipt over a public RPC;
its trade executes about one Unichain block later.

| Arb send delay | loops | arb paid FeeReflex fee | arb lost money | extracted, control | extracted, guarded | LP loss reduction |
|---|---|---|---|---|---|---|
| 0 s | 3 | 3/3 | 3/3 | 45.51 | −8.46 | 100% (conservative) |
| 2 s | 3 | 3/3 | 3/3 | 44.51 | −8.97 | 100% (conservative) |
| 4 s | 3 | 3/3 | 0/3 | 45.52 | 11.17 | **75.5%** |
| 6 s | 3 | 3/3 | 0/3 | 44.51 | 11.05 | **75.2%** |
| 10 s | 2 | 2/2 | 0/2 | 30.01 | 7.41 | **75.3%** |
| all | 14 | 14/14 | 6/14 | 210.05 | 12.19 | **85.9%** conservative · 94.2% raw |

How to read it:
- **When the arbitrageur sees the higher fee and sizes its trade for it (4–10 s): LPs lose about
  75% less** (75.2–75.5%, 8 loops). This is the figure to quote; it matches the deterministic model.
- **Arbitrageurs sent within 0–2 s all executed after the reference landed** (6/6) and, having sized
  their trade for the old 0.30% fee, lost money. LPs gained; the conservative metric counts that as
  0 extraction (100% reduction) rather than more. This shows the Omni loop beats a public-RPC bot; it
  does **not** show it beats real bots. §7 tests that, and it mostly doesn't.
- Both pools end each loop at the same price band: price accuracy is unchanged.

### Gas (receipts, p50 of 14)

| Transaction | gas |
|---|---|
| Base: lead-pool shock swap (benchmark's own trade) | 116,467 |
| Lasna: `react()` that requested the callback | 106,088 |
| Unichain: callback transaction (`setReference` via Reactive's proxy) | 80,863 |
| Unichain: arbitrage swap, guarded pool | 131,001 |
| Unichain: arbitrage swap, control pool | 116,803 |
| **Hook overhead per swap** (guarded − control) | **14,198** |

Lasna cost, from the Reactive contract's balance: ≈ 0.05 lREACT for a loop with no clean-up and
≈ 0.2 lREACT for a loop with 9 clean-up rounds (every guarded-pool swap triggers a paid `react()`).

## 2. Comparison across methods

| Metric | Foundry model | Fork rehearsal (simulated Reactive, ~1 s legs) | **Live, corrected (FINAL)** |
|---|---|---|---|
| LP loss reduction, arbitrageur correctly sized after the reference | 76% (incl. trading after expiry) | 74.9–75.9% | **75.2–75.5%** |
| Full loop p50 | n/a | 2,599 ms (configured delay, meaningless for Omni) | **3,656 ms wall · 2 s chain** |
| Delivery | n/a | 24/24 (stand-in) | **14/14** |
| Hook gas overhead per swap | 43,803 `beforeSwap` cold, direct call | — | **14,198** (whole-swap difference) |
| Callback execution | 34,242 (`setReference` alone) | — | **80,863** (whole tx incl. proxy) |
| `react()` | 42,623 non-pushing / 254,694 pushing (vs mock) | — | **106,088** (whole tx) |

Gas figures measure different things (a single function vs a whole transaction) and are listed
side by side only to show where each comes from.

**Fork rehearsal with simulated legacy timing (~7 s react leg):** 0/12 arbitrageurs paid the higher
fee, 0.1% savings. Simulated; an illustration of why loop speed matters, not a measurement of the
legacy network.

## 3. Superseded: live benchmark v1 (24 loops, 13:49 UTC)

**Superseded because its LP-savings figures are wrong.** The clean-up loop read pool state from a
load-balanced public RPC right after its own swaps, sometimes got pre-swap state, re-sent an
executed trade (`PriceLimitAlreadyExceeded`) and stopped. 16 of its last 50 Unichain transactions
reverted, guarded pools were left unconverged, and the next loop's gap shrank (82–103 bps instead
of ~170), inflating savings to 90.0% conservative / 96.0% raw. The corrected run pins every read to
the block of the benchmark's latest receipt and counts reverts (72 clean-up swaps, 0 reverted).

Still valid from v1 (not affected by the bug, all 120 hashes re-verified): **24/24 callbacks
delivered**, wall-clock p50 3,880 ms / p95 5,221 ms, chain p50 2 s. These are **not** merged into
the final latency table above; they agree with it.

## 4. Delivery across every live loop

Delivery is independent of the clean-up bug, so it can be counted across runs, stated as such:
first loop 1/1 + v1 24/24 + corrected 14/14 + incomplete loop 14 1/1 = **40 price shocks, 40
callbacks delivered by Reactive**, none missed (each shock's exact block appears as the origin block
of a delivered `ReferenceSet`, checked on the explorers). The reactive contract requested 56
callbacks in total, equal to its `callbacksSent` counter and to the hook's 56 `ReferenceSet` events.
By the reason code in each Lasna `ReferencePushed` event: 37 drift corrections, 18 refreshes and 1
initial push (gap unknown), covering 40 distinct origin blocks. The 16 pushes beyond one per shock
repeat an origin block that was already pushed. A push triggered by a Base swap always carries a new
origin block, so these 16 can only come from the re-arm path triggered by swaps on the guarded pool
(which reuses the last lead block): on-chain evidence of the cost described in finding F1
(docs/SECURITY.md).

## 5. Compiler note

The deployed contracts were compiled with **solc 0.8.38** (Sourcify records it; source byte-identical
to `src/`). The Foundry unit tests compile the hook with **0.8.26**, because they import Uniswap's
PoolManager, which is pinned to that version. Same source, different compiler: the unit tests check
the logic, while the deployed 0.8.38 bytecode itself was exercised by the fork rehearsal and by every
live loop above. See the comment in `foundry.toml`.

## 6. Reproduce

```bash
cd bench
node verify-results.ts ../results/live-2026-11-15T14-03-05-394Z.json      # 70 receipts
node audit-savings.ts  ../results/live-2026-11-15T14-03-05-394Z.json --out-name=live-corrected-final
node summary.ts        ../results/live-2026-11-15T14-03-05-394Z.json --out-name=live-corrected-final
```
All read-only.

## 7. Is 2 seconds fast enough on real pools?

**Not in the two we tested.** We replayed every swap from 26 November to 2 December 2026. Both plans were committed before
their results: [plan 1](EVALUATION-PLAN.md) and [plan 2](EVALUATION-PLAN-2.md).

| Uniswap v4 pool on Unichain | Volume | LP loss opened by Base moves | Median delay of those trades | Share of that loss later than 2 s |
|---|---|---|---|---|
| [ETH/USDC 0.05%](../results/mainnet-replay/README.md) | $14.32 million | $271 | 0.4 s | **2.2%** (95% interval 1.1% to 3.8%) |
| [ETH/USDC 0.30%](../results/mainnet-replay-30bps/README.md) | $13,802 | $1.30 | 0.6 s | **15.4%** (8.3% to 25.2%) |

The second result is less certain. With Unichain's clock shifted by one second, its interval includes 50%.

**Exploratory:** in the 0.05% pool, the fee rule would recover 81.1% of that loss with no delay, 58.3% at 0.2 s, 39.1% at
0.4 s, 3.6% at 1 s and 1.8% at 2 s.

Confidence intervals for the testnet run in §1 are in
[CONFIDENCE-INTERVALS.md](../results/CONFIDENCE-INTERVALS.md). They were chosen after that run.
