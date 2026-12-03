# Likely judge questions, with answers

"Corrected run" means the final live benchmark ([RESULTS.md](RESULTS.md) §1). "Replay" means the two studies of real
mainnet trades ([0.05% pool](../results/mainnet-replay/README.md), [0.30% pool](../results/mainnet-replay-30bps/README.md)).

### The hardest question

**Real bots are faster than 2 seconds. Does this help anyone today?**
Not on the two real pools we tested. We replayed a week of real trades, and the median losing trade came 0.4 s after the
Base move in one pool and 0.6 s in the other. Only 2.2% and 15.4% of that loss arrived later than 2 s.

What the project gives today is a working mechanism and the speed it needs. In the 0.05% pool the same fee rule recovers
81% of the loss from Base moves with no delay, 58% at 0.2 s and 2% at 2 s. A slower market may exist where 2 s is enough.
We haven't found one, so we don't claim it.

**Why publish a result that goes against you?**
We committed the method and the wording of each possible claim before computing anything (`20c81b0`, `3821ca8`). A judge
would ask this question anyway, and the answer is useful to anyone building a hook like this.

**Why stop at two pools?**
If we kept testing pools until one looked good, that result would mean little. The second plan says it is the last one.

**How are you different from Lagless, Tremor, Parallax and Hikae?**
The idea is similar, and each does something better than us (see the README table). Hikae can charge a bot that trades
before the update; we can't. In their repositories we found no test on real market trades and no evaluation plan
committed before results. That is what we add.

### Execution

**Does it really run on-chain, through Reactive?**
Yes. 40 price shocks on Base Sepolia, 40/40 with a callback delivered on Unichain Sepolia carrying
that shock's exact origin block (checked against the explorers' logs). The hook has emitted 56
`ReferenceSet` events, equal to the reactive contract's `callbacksSent` counter. By reason code:
37 drift corrections, 18 refreshes, 1 initial push; the 16 beyond one-per-shock repeat an
already-pushed origin block, which only the guarded-swap re-arm path can produce. All 14
corrected-run callbacks were sent by Reactive's deliverer
`0xf7e866d7…1ddb`, never by our wallet. Example loop: Base `0x2c669b8a…9103c` → Lasna
`0xefbe9b28…1684b` → Unichain `0x97db1145…a9a9c` (links in the README).

**What latency did you measure, and how?**
Corrected run, 14 loops: origin block → callback block **p50 2 s, p95 4 s** (chain timestamps,
1 s resolution); wall clock between seeing the two receipts **p50 3,656 ms, p95 4,618 ms** (upper
bound, 250 ms polling). The Lasna leg is within about 1 s (its timestamps read −1…+1 s against Base:
different sequencers' clocks). Code: `bench/run.ts`.

**Why didn't you run 20+ loops?**
We ran 24 first (v1, superseded because of a benchmark bug, see below), then 14 corrected loops,
stopped by choice when the testnet REACT budget ran low. We report 14 rather than mixing runs.
Delivery and latency from v1 remain valid and agree (24/24, p50 2 s chain).

**What was wrong with the first benchmark?**
Its clean-up step read pool state from a load-balanced public RPC right after its own swaps,
sometimes saw pre-swap state, re-sent executed trades (`PriceLimitAlreadyExceeded`) and stopped.
The guarded pool stayed partly mispriced, which flattered savings (90%/96%). We found it in our own
audit, pinned reads to our latest receipt's block, re-ran (72 clean-up swaps, 0 reverts), and kept v1
in `results/superseded/` with an explanation.

### Integration

**Is the reactive contract doing real work, or is it a relay?**
It decides. It holds both pools' prices (orientation-corrected), and pushes only when the gap is
≥ 30 bps and no fresh reference exists, when the reference drifted ≥ 10 bps (including the price
moving back), or before its own pool's price is known. Everything else is dropped: Base makes
5 blocks/s and most swaps must not become paid callbacks (`test_burstOfSwapsSendsOneCallback`).
The hook can't make that decision: it can't see Base.

**Why is the fee computed in the hook and not sent by the reactive contract?**
The right fee depends on the pool price *at swap time*, which changes between the callback and the
swap. The reactive contract supplies the truth; the hook prices each swap against it.

**How does the hook know a callback is genuine?**
`msg.sender` must be Unichain's Reactive callback proxy **and** the first argument (which the proxy
overwrites with the requesting reactive contract's address) must equal our reactive contract, set
once and never changeable. Older observations are ignored by `originBlock`.

### Usefulness

**Who is this for?**
Passive LPs in a pool whose price is set somewhere else first. In many of the largest Uniswap pools, losses to
arbitrage are bigger than the fees LPs earn ([Fritsch and Canidio, 2024](https://arxiv.org/abs/2404.05803)). It helps
them only if the loop is faster than the bots, which wasn't true in the two pools we tested.

**What do LPs actually gain?**
On testnet, when the arbitrageur trades after the reference and sizes for the higher fee, LPs lost **75.2–75.5%
less** than in an identical plain pool (corrected run, 8 loops), matching the Foundry model (76%).
Arbitrageurs that sized for the old fee (all 6 sent within 0–2 s) lost money. Conservative total
over 14 loops: 85.9%. An independent audit rebuilt these numbers from 100 raw swap events and
matched to the wei.

**Doesn't a higher fee hurt traders?**
Normal users trading against the move always pay the base fee. Arbitrage still closes the gap down
to the normal fee band, so the pool's price is as accurate as a plain pool's (proved by
`testFuzz_arbStillClosesGapDownToBaseBand`). A normal user trading *in the arbitrage direction*
during the window does pay more (capped at 5%, ≤ 60 s): an honest cost.

**Doesn't a fast bot just beat you?**
Yes, and it then pays the base fee. Our own testnet bot uses public RPCs and never beat the loop in the corrected run
(0/6 at 0–2 s; in v1, 2 of 4 zero-delay trades did). Real bots are much faster: see the first question. We haven't run a
fast bot of our own against the live pool.

**Why Omni and not the old network?**
The fee is only useful if it lands before the arbitrage. Live Omni loop: 2 s (chain). In a fork
rehearsal with *simulated* ~7 s react timing, 0/12 arbitrageurs in a 0–9 s sweep paid the higher fee.

### Craft and security

**How is it tested?**
60 Foundry tests including fuzzing, gas measurements and an economic A/B test against a real v4
PoolManager; 98% line coverage on `src/`; full deployment rehearsed on forks of all three chains
(which caught two real deployment bugs); source verified on Sourcify (exact match). We also broke 36
safety guards one at a time to see if a test fails: 26 were caught at first, and all 36 after we added 8 tests.

**What can go wrong?**
See docs/SECURITY.md. Main one (F1): every guarded-pool swap triggers a paid `react()`, so swap spam
can drain the reactive contract's REACT. The pool then fails safe to a normal 0.30% pool. Fix for a
redeploy: drop that subscription or rate-limit re-arms.

**What about a manipulated lead pool?**
Fee capped at 5%, references expire in 60 s, gaps > 10% are treated as untrusted (base fee), and the
reactive contract corrects as soon as the lead price returns. On a thin lead pool the 10% fail-open
can be used to switch the guard off, so production needs a deep or aggregated lead venue.

**Gas?**
Live p50: hook adds 14,198 gas per swap; callback tx 80,863; `react()` 106,088 on Lasna.

**Isn't this just dynamic fees, which already exist?**
Oracle-driven dynamic fees against LVR are an active research area, and we don't claim the idea of
dynamic fees. Our contribution is the trigger: keeperless, cross-chain, seconds-scale, built on
Reactive Omni and measured live, plus a fee curve that provably keeps prices accurate.

**What would you do next?**
Work on speed first, because the replay shows it decides whether this helps. Then look at Hikae's approach of settling
after the trade. After that: fix F1 (subscription cost), aggregate several lead venues, multisig ownership, and calibrate the
capture share `c` against real arbitrage flow.
