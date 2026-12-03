# DoraHacks submission: FeeReflex

Copy-paste source for the Reactive Omni Buildathon form. Track: **Every Second Counts**. Testnet numbers come from
[RESULTS.md](RESULTS.md), and real-market numbers from the two studies in `results/mainnet-replay*/`.

## Name

FeeReflex

## One-liner (vision)

A Uniswap v4 pool that raises its own fee when its price goes stale. Built on Reactive Omni, measured live, then tested
against a week of real trades to see what each fraction of a second is worth to LPs.

## Links

- Repository: https://github.com/parthpawar1117/feereflex
- Demo site: https://feereflex.vercel.app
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
`ReferencePushed` event. Each leg is a separate, linkable transaction. With 14 loops, the 95% interval is 2 to 3 s for
the median by chain time and 76.8% to 100% for delivery.

We also measured what that latency is worth. On our testnet pools, a bot that traded after the warning and allowed for
the fee took about 75% less than from an identical plain pool. On two real Unichain pools, 2 s is too slow: only 2.2%
and 15.4% of the loss from Base price moves arrived later than that (details in the description).

## Form Q4: Was this your first time building with Reactive? Your first smart contract?

Yes to both. This was my first time building with Reactive and my first smart contract.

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

**A real example.** On 1 December 2026 at 22:37 UTC, the ETH price moved on Base. The same pair on Unichain still offered
the old price. About 1.4 seconds later one trade took $9.84 from the people who funded that pool
(Unichain mainnet, `0x8bd03e25718546f56bb06c0402035b76841de687b55b632250784d21442a5b96`). The pool charged it the usual
0.05%. Researchers call this loss-versus-rebalancing (Milionis et al., 2022, arXiv 2208.06046). In many of the largest
Uniswap pools it is bigger than the fees LPs earn (Fritsch and Canidio, 2024, arXiv 2404.05803).

**What FeeReflex does.** It warns the Unichain pool, which then charges those trades more. There is no server or bot of
ours in between. No real users yet: we have live testnet loops and a replay of real trades.

**How it works.** A reactive contract on Lasna watches a Uniswap v4 lead pool on Base Sepolia and
our pool on Unichain Sepolia. When the lead price moves, it calls back into a Uniswap v4 hook on
Unichain. The hook prices every swap by direction: a trade moving our price toward the true price
(an arbitrage) pays `base + 60% × (gap − base)`; a trade in the other direction pays the normal fee.
Arbitrage still closes the gap down to the normal fee band, so prices stay accurate; the
arbitrageur just hands LPs most of the gap. References expire after 60 s, so the pool fails safe.

**It works on testnet.** 14 of 14 warnings arrived, with a median of 2 s by chain time. When our bot traded after the
warning and allowed for the fee, it took about 75% less than from an identical plain pool. All 70 recorded transactions
were fetched again and match, and the savings were rebuilt from 100 raw swap events.

**It is too slow for the real pools we tested.** We replayed every swap of one week (26 November to 2 December 2026) in
two ETH/USDC pools on Unichain. We committed the method and the wording of each possible claim before computing results.
- 0.05% pool, $14.3 million volume: the median losing trade came 0.4 s after the Base move. Only 2.2% of that loss (95%
  interval 1.1% to 3.8%) arrived later than 2 s.
- 0.30% pool, $13,802 volume: median 0.6 s, and 15.4% (8.3% to 25.2%) arrived later than 2 s.

**What each fraction of a second is worth.** In the 0.05% pool, the same fee rule would recover 81% of the loss from Base
moves with no delay, 58% at 0.2 s, 39% at 0.4 s, 4% at 1 s and 2% at our 2 s. We chose this breakdown after seeing the
main result. It shows the fee rule isn't the weak part, and it gives a speed to aim for.

**How it compares.** Lagless, Tremor, Parallax and Hikae also protect LPs in this track. Hikae can even charge a bot that
trades before the update, which we can't. In their repositories we found no test on real market trades. That test is what
we add.

**Why Omni.** The fee only matters if it lands first. Blocks of about 1 second make a 2 s loop possible. The old network's
blocks took about 7 seconds.

**Integration.** The reactive contract decides: it mirrors both prices (with token-order
correction), de-duplicates Base's 5 blocks/s, refreshes before expiry, corrects drift when the lead
price moves back, and pushes before its own pool's price is known. The hook only enforces, per swap,
with the live price, after authenticating both the proxy and the injected sender.

**Craft.** 60 contract tests (fuzz, gas, and an economic test against a real PoolManager). We broke 36 safety guards one at
a time: the tests caught 26 at first, and all 36 after we added 8 tests. Also 20 analysis tests, verified source, a one-command deploy, a threat model, eight lessons in docs/learn, and a demo page that needs no wallet.

**For the Reactive team.** Four feature requests from problems we hit, in docs/REACTIVE.md: a minimum interval on
subscriptions, the origin timestamp in `LogRecord`, one ID that links the whole loop, and an official local relay.

**Honest limits.** Testnet only, not audited. A bot faster than the loop pays the base fee, and on the real pools we
tested most are. We haven't found a market where 2 s is enough.
Every swap on the guarded pool triggers a paid `react()` on Lasna (≈ 0.0106 lREACT each), so swap
spam could drain the reactive contract's REACT; the pool then falls back to a normal 0.30% pool
(finding F1, fix described for a redeploy).
A first 24-loop benchmark is kept as superseded: its clean-up step hit stale RPC reads, which
inflated savings; we found it, fixed it and re-ran. Details in docs/RESULTS.md and docs/SECURITY.md.

## Tags

Reactive Network · Uniswap v4 · Hooks · DeFi · LVR · Cross-chain · Unichain · Base
