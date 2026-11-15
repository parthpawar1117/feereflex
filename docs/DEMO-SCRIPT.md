# Demo video: script and recording checklist (target 2:50, hard limit 3:00)

Judges score **Execution** first (*"we want to see the reactive transactions and the callbacks they
trigger on-chain"*), then Integration, Usefulness, Craft. The video follows that order. **Every number
on screen comes from docs/RESULTS.md.** Never say one that isn't there.

**Funding reality:** the reactive contract has ~0.27 lREACT and there is no more funding. The video
therefore shows **recorded on-chain evidence**: every transaction is live on the explorers forever.
An optional live loop is described at the end; it costs ≈ 0.05 lREACT and needs your explicit OK.

## Before recording

- [ ] Browser zoom 125%, notifications off, 1080p, mic checked.
- [ ] Tabs open, in this order:
  1. GitHub README (top: the measured-results table)
  2. Basescan: `0x2c669b8ac947ba1f5ac15ce3c6593c2a81bea67b17e8b4d43c1708a90459103c` (loop 2 origin)
  3. Reactscan (Lasna): `0xefbe9b28bd37ebe1034fd60184226d74ed63a905c0089049af84c31b0fb1684b` (react)
  4. Uniscan: `0x97db1145d967222447ed46368241dc031152f49c626dc9017782c6efe8dc9a9c` (callback, show the **From** = Reactive's deliverer)
  5. Uniscan: `0xd9f6160a4e5c87289734e9a0c39f998269381dc73945f000f3c68975abd60ecb` (guarded arb, fee 11580 = 1.158%) next to `0xce7da208df6aff36829e127301ee8211a0baac0aad9462aa79c54cd8312a47ad` (control arb, 3000 = 0.30%)
  6. docs/RESULTS.md on GitHub, scrolled to the LP-savings table
  7. `src/FeeReflexReactive.sol` at `_maybePush`; `src/FeeReflexHook.sol` at `quoteFee`
- [ ] Terminal, font ≥ 18 pt, in `bench/`, ready to run the read-only checks:
  `node verify-results.ts ../results/live-2026-11-15T14-03-05-394Z.json` (takes ~1 min: start it before the scene)
- [ ] Rehearse once with a timer.

## Script

| Time | Screen | Say |
|---|---|---|
| 0:00–0:20 | README title + results table | "When a price moves on one chain, every other pool is stale for a few seconds and arbitrageurs take the difference out of LPs. FeeReflex makes them hand most of it back." |
| 0:20–0:40 | README diagram | "A reactive contract on Lasna watches a Uniswap v4 pool on Base. When the price moves, it calls back into a v4 hook on Unichain. The hook makes trades toward the true price pay more; normal trades pay the normal fee." |
| 0:40–1:20 | Tabs 2 → 3 → 4 | "Here's one live loop. A 2% swap on Base Sepolia. Within about a second, Reactive runs our contract on Lasna, which decides this move is worth acting on. One second after the Base block, about two seconds wall-clock, the callback lands on Unichain, sent by Reactive's own deliverer, not by me." (Loop 2 is one of the fastest; the median is 2 s, which the next scene states. Don't say "same second": Lasna's timestamp reads 1 s *earlier* than Base's because the chains' clocks differ.) |
| 1:20–1:40 | Tab 5, both arbs | "Then an arbitrageur hits both pools: our guarded pool and an identical plain one. Same trade direction: 1.16% fee on ours, 0.30% on the plain pool." |
| 1:40–2:05 | Tab 6 | "Over 14 live loops: 14 of 14 callbacks delivered, median 2 seconds. When the arbitrageur traded after the update, LPs lost about 75% less than on the plain pool, in line with the 76% our model predicts. Arbitrageurs we sent within two seconds all arrived after the update and lost money." |
| 2:05–2:25 | Terminal: `verify-results` output | "Every number is checkable. This script re-fetches all 70 transactions from the three chains, and a separate audit rebuilt the savings from 100 raw swap events, matching to the wei." |
| 2:25–2:45 | Tab 7 | "The reactive contract does the deciding: it mirrors both pools, filters Base's five blocks a second, refreshes, and corrects when the price moves back. The hook enforces per swap with the live price." |
| 2:45–2:55 | README "Why it needs Omni" | "Speed is the whole point. When we simulated a seven-second react step on forks of these chains, none of the arbitrageurs in our sweep paid the higher fee. With Omni's one-second blocks, the live loop takes two." (Say "simulated": that comparison is a fork rehearsal, not a live measurement.) |

## Optional: one live loop on camera (only with your explicit approval)

Costs ≈ 0.05 lREACT (no clean-up rounds at a 0 s delay), affordable once with ~0.27 left:
`node run.ts --label demo --delays 0 --repeat 1 --ref-timeout-ms 60000`
Do it once off camera first only if you approve two loops (≈ 0.1 lREACT). The pools currently sit
173 bps from the lead price (incomplete loop 14), so the arbitrage in that loop will be larger than
usual; that is expected and fine.

## After recording
- [ ] Watch once at 1×: every number matches docs/RESULTS.md.
- [ ] Upload unlisted (YouTube/Loom); paste the link into README and docs/SUBMISSION.md.
