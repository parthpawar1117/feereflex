# DoraHacks submission: FeeReflex

Copy-paste source for the Reactive Omni Buildathon form. Every number is from the corrected live
benchmark (docs/RESULTS.md §1) unless it says otherwise. Track: **Every Second Counts**.

## Name

FeeReflex

## One-liner (vision)

A Uniswap v4 pool that raises its own fee the moment its price goes stale, so arbitrageurs pay LPs
instead of draining them. Keeperless and cross-chain on Reactive Omni, measured live.

## Links

- Repository: https://github.com/parthpawarsnap11-create/feereflex *(make public before submitting)*
- Demo video: *(add after recording, < 3 min; script in docs/DEMO-SCRIPT.md)*

## Form Q1: Deployed contract addresses, and which network (Reactive mainnet or Lasna)?

**Reactive Lasna testnet** (5318007). Origin: Base Sepolia (84532). Destination: Unichain Sepolia
(1301). All source verified on Sourcify (exact match: creation and runtime).

- FeeReflexReactive (reactive contract), Lasna: `0xb313C579ba754C1d04046Bd9c47eDdD88daa2eA4`
- FeeReflexHook (Uniswap v4 hook, callback receiver), Unichain Sepolia: `0x5323057F37Af59216D7de5CA7c3e965c57f8A080`
- Guarded pool (dynamic fee + hook), Unichain Sepolia, PoolId `0x1e718e93d536b597e4134dbb9eb6010d8904d4377be6f4287413109b0a273197`
- Control pool (plain 0.30%, for A/B measurement), Unichain Sepolia, PoolId `0xec1871fc64f4af562778c9b10d30432f083779b63f27b9aef4071bf9d886e952`
- Lead pool (plain 0.30%), Base Sepolia, PoolId `0x33d3ba4ccca57ab35dace2e36b2186d94853af958311ff9d6bc4fd8d6bed3d00`
- Official Uniswap v4 PoolManagers: Unichain Sepolia `0x00B036B58a818B1BC34d502D3fE730Db729e62AC`, Base Sepolia `0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408`

## Form Q2: Transaction hashes showing the full loop, from origin event to callback

Loop 2 of the corrected benchmark (arbitrageur at 4 s):
1. Origin, Base Sepolia, lead-pool swap: `0x2c669b8ac947ba1f5ac15ce3c6593c2a81bea67b17e8b4d43c1708a90459103c`
2. Reactive, Lasna, `react()` requests the callback: `0xefbe9b28bd37ebe1034fd60184226d74ed63a905c0089049af84c31b0fb1684b`
3. Callback, Unichain Sepolia, `setReference` via Reactive's proxy: `0x97db1145d967222447ed46368241dc031152f49c626dc9017782c6efe8dc9a9c`
4. Effect, Unichain Sepolia, arbitrage on the guarded pool pays 1.158% (`0xd9f6160a4e5c87289734e9a0c39f998269381dc73945f000f3c68975abd60ecb`); the same trade on the control pool pays 0.30% (`0xce7da208df6aff36829e127301ee8211a0baac0aad9462aa79c54cd8312a47ad`)

All 14 loops with all five hashes each: `results/SUMMARY-live-corrected-final.md`. Re-verify with
`bench/verify-results.ts` (read-only).

## Form Q3: For Every Second Counts: what full-loop latency did you measure, and how?

From the Base swap to the hook storing the new reference on Unichain, over 14 live loops:
**p50 2 s, p95 4 s by block timestamps** (origin block → callback block, 1 s resolution), and
**p50 3.66 s, p95 4.62 s wall clock** (time between seeing the two receipts while polling public RPCs
every 250 ms, so an upper bound). The Lasna `react()` lands within about 1 s of the origin block.
14/14 delivered; 40/40 across every live shock we sent.

Method: `bench/run.ts` sends a 2% swap on the Base lead pool, polls for the hook's `ReferenceSet`
event (which carries the origin block), and finds the Lasna transaction by the reactive contract's
`ReferencePushed` event. Each leg is a separate, linkable transaction. Then an arbitrageur trades
the guarded pool and an identical plain pool after a set delay, which measures what the latency is
worth: arbitrageurs who traded after the reference landed and sized for it took **75.2–75.5% less**
from LPs than on the plain pool; all six sent within 0–2 s executed after the reference and lost money.

## Form Q4: Was this your first time building with Reactive? Your first smart contract?

*(your answer)*

## Form Q5: What was the hardest part of building with Reactive?

Thinking about state that arrives from two chains in an order you don't control. Three concrete
cases:
1. The reactive contract learns our own pool's price only from that pool's events, so right after
   deployment it knew the lead price but not ours, and the first price move was silently ignored.
   A rehearsal on forks of all three chains (with a local stand-in for Reactive) caught it; it now
   pushes when the gap is unknown and lets the hook measure the gap.
2. Callbacks are independent transactions that can land out of order, so the hook keys references
   by the origin block and ignores older ones.
3. Base makes 5 blocks/s; turning each swap into a paid callback would be wasteful, so the reactive
   contract de-duplicates, refreshes and corrects drift itself.
Also: the proxy injecting the reactive contract's address as the first argument is elegant, but the
destination has to be designed around it from the start.

## Description (DoraHacks page)

**The problem.** When an asset's price moves on one venue, every other pool still quotes the old
price for a few seconds. Arbitrageurs trade against the stale price, and their profit comes out of
liquidity providers: loss-versus-rebalancing (LVR). Every arbitrage project in this track takes that
value. FeeReflex is the defence.

**How it works.** A reactive contract on Lasna watches a Uniswap v4 lead pool on Base Sepolia and
our pool on Unichain Sepolia. When the lead price moves, it calls back into a Uniswap v4 hook on
Unichain. The hook prices every swap by direction: a trade moving our price toward the true price
(an arbitrage) pays `base + 60% × (gap − base)`; a trade in the other direction pays the normal fee.
Arbitrage still closes the gap down to the normal fee band, so prices stay accurate; the
arbitrageur just hands LPs most of the gap. References expire after 60 s, so the pool fails safe.

**Measured live** (14 loops, every transaction re-verified on-chain, savings independently rebuilt
from 100 raw swap events and matched to the wei):
- Full loop p50 **2 s** (block timestamps), 3.66 s wall clock; 14/14 delivered (40/40 overall).
- Arbitrageurs that traded after the reference took **75.2–75.5% less** from LPs than on an
  identical plain pool; the deterministic model predicts 76%.
- Hook overhead 14,198 gas per swap; callback 80,863 gas; `react()` 106,088 gas.

**Why Omni.** The fee only matters if it lands first. With ~1 s blocks the loop is 2 s; in a fork
rehearsal with simulated ~7 s react timing, no arbitrageur in a 0–9 s sweep paid the higher fee.

**Integration.** The reactive contract decides: it mirrors both prices (with token-order
correction), de-duplicates Base's 5 blocks/s, refreshes before expiry, corrects drift when the lead
price moves back, and pushes before its own pool's price is known. The hook only enforces, per swap,
with the live price, after authenticating both the proxy and the injected sender.

**Craft.** 52 tests (fuzz, gas, an economic A/B test against a real PoolManager), 98% line
coverage, one-command deploy with a mined hook address, a fork rehearsal of all three chains,
verified source, a threat model, and eight lessons in docs/learn.

**Honest limits.** Testnet only, not audited. An arbitrageur faster than the loop pays the base fee.
Every swap on the guarded pool triggers a paid `react()` on Lasna (≈ 0.0106 lREACT each), so swap
spam could drain the reactive contract's REACT; the pool then falls back to a normal 0.30% pool
(finding F1, fix described for a redeploy).
A first 24-loop benchmark is kept as superseded: its clean-up step hit stale RPC reads, which
inflated savings; we found it, fixed it and re-ran. Details in docs/RESULTS.md and docs/SECURITY.md.

## Tags

Reactive Network · Uniswap v4 · Hooks · DeFi · LVR · Cross-chain · Unichain · Base
