# FeeReflex

**A Uniswap v4 pool that raises its own fee the moment its price goes stale, so arbitrageurs pay liquidity providers instead of draining them.**

Built for the [Reactive Omni Buildathon](https://dorahacks.io/hackathon/reactive-omni-buildathon) · Track: **Every Second Counts**
Chains: **Base Sepolia → Reactive Lasna → Unichain Sepolia** · Real Uniswap v4 pools on both sides, no mock AMM.

---

## The problem

When the price of an asset moves on one venue, every other pool still quotes the old price for a few seconds. Arbitrageurs buy cheap from the stale pool and sell at the new price elsewhere. That profit comes straight out of the pool's liquidity providers (LPs). The research name for it is **LVR, loss-versus-rebalancing**, and it's a big reason passive LPs lose money even while they earn fees.

Today the fix needs an off-chain bot watching prices and racing transactions in. FeeReflex replaces the bot with a reactive contract, and Reactive Omni's ~1 s blocks make that fast enough to matter.

## How it works

```mermaid
sequenceDiagram
    participant B as Base Sepolia<br/>(lead v4 pool)
    participant R as Reactive Lasna<br/>FeeReflexReactive
    participant U as Unichain Sepolia<br/>v4 pool + FeeReflexHook
    participant A as Arbitrageur
    B->>R: Swap event (price moved 2%)
    Note over R: holds both pools' prices<br/>gap ≥ trigger? not a duplicate?
    R->>U: callback: setReference(true price)
    A->>U: swap toward the true price
    Note over U: beforeSwap: toxic direction<br/>fee = base + 60% × (gap − base)
    U-->>A: arb still trades, but pays LPs
    U->>R: ReferenceSet event (delivery confirmed)
```

1. **Lead pool moves (Base Sepolia).** Any swap on the lead pool emits the PoolManager's `Swap` event.
2. **The reactive contract decides (Lasna).** It mirrors both pools' prices and computes the gap. It pushes a reference price only when the gap matters and isn't a duplicate (Base makes 5 blocks/s, so de-duplication matters).
3. **The hook prices every swap (Unichain Sepolia).**
   - A swap that moves our price **toward** the true price is an arbitrage. It pays `base + 60% × (gap − base)`.
   - A swap in the **other** direction is ordinary user flow and pays the normal fee.
4. **Fail-safe.** References expire after 60 s. If the reactive side ever stops, the pool behaves like a normal pool.

## Results so far

| What | Result | Where |
|---|---|---|
| Arb extraction from LPs after a 2% shock (local v4 PoolManager, rational arbitrageur, every round counted) | **76% lower** than an identical plain 0.30% pool | `test_LPsKeepMoreOfTheGap` |
| Price accuracy after arbitrage | Same as a normal pool (both converge to the 0.30% band) | same test |
| Test suite | 34 tests incl. fuzzing, against a real v4 PoolManager | `forge test` |
| Live full-loop latency (Base → Lasna → Unichain) | *in progress, see roadmap* | `results/` |

The 76% assumes the reference arrives before the arbitrageur. How often that happens on the live chains, and how it depends on arbitrageur speed, is exactly what the live benchmark measures.

## Design decisions

| Decision | Why |
|---|---|
| Charge `c × (gap − base)`, not `c × gap` | Arbs remain profitable down to the normal fee band, so prices still get fully corrected. Charging on the whole gap would leave the pool stuck 0.75% off the true price (proved in `testFuzz_arbStillClosesGapDownToBaseBand`). |
| Direction-aware fee | Normal users trading the other way never pay more. |
| Decision logic on Reactive, enforcement in the hook | The reactive contract sees both chains, so it decides *when* to act. The hook sees the live pool, so it decides *how much* to charge per swap. |
| Timestamps, not block numbers | Base Sepolia makes a block every 200 ms (hackathon rule). |
| Out-of-order protection | Callbacks are separate transactions. An older lead-chain observation can never overwrite a newer one. |
| Hook refuses static-fee pools | A static pool would silently ignore the fee override. |

## Run it

```bash
git clone --recursive https://github.com/<you>/feereflex && cd feereflex
forge test -vv --no-dynamic-test-linking
```

Needs [Foundry](https://getfoundry.sh). Compiles with two solc versions automatically (PoolManager is pinned to 0.8.26, reactive-lib-omni needs ^0.8.29; see `foundry.toml`).

## Repository map

| Path | What |
|---|---|
| `src/FeeReflexHook.sol` | Uniswap v4 hook on Unichain: per-swap pricing, callback entry point |
| `src/FeeReflexReactive.sol` | Reactive contract on Lasna: subscriptions, decision rule, callbacks |
| `src/libraries/FeeMath.sol` | Shared math: price gap from sqrt prices, fee curve |
| `test/` | Unit, fuzz and economic tests |
| `docs/learn/` | Step-by-step lessons explaining every concept used here |

## Roadmap

- [x] Contracts, 34 tests, economic A/B test
- [ ] Hook address mining + deploy scripts (Base Sepolia, Unichain Sepolia, Lasna)
- [ ] First live loop with tx hashes
- [ ] Benchmark: 20+ loops, p50/p95 latency, LP savings vs arbitrageur speed, Omni (~1 s) vs legacy (~7 s)
- [ ] Demo video (< 3 min)

## Limits (stated plainly)

- Testnet only, not audited.
- On testnet we control both pools and the test arbitrageur.
- An arbitrageur faster than the full loop (~2–3 s expected) still pays only the base fee. The benchmark measures this window instead of hiding it.
- Oracle-driven dynamic fees against LVR are an active research area. FeeReflex's contribution is a keeperless, cross-chain, ~1 s trigger built on Reactive Omni.

## License

MIT
