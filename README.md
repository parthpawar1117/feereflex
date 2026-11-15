# FeeReflex

**A Uniswap v4 pool that raises its own fee the moment its price goes stale, so arbitrageurs pay
liquidity providers instead of draining them. Keeperless and cross-chain on Reactive Omni.**

Reactive Omni Buildathon · Track **Every Second Counts** · Base Sepolia → Reactive Lasna → Unichain Sepolia ·
real Uniswap v4 pools on both sides, no mock AMM · all contracts source-verified (Sourcify, exact match)

| Measured live (14 loops, 2026-11-15, every tx hash verified) | |
|---|---|
| Full loop, Base swap → reference stored on Unichain | **p50 2 s** (chain timestamps) · **p50 3.66 s** (wall clock, upper bound) · p95 4 s / 4.6 s |
| Callbacks delivered by Reactive | **14/14** (40/40 across every live price shock we sent) |
| LP loss vs an identical plain pool, arbitrageur sized for the higher fee | **75.2–75.5% lower** (8 loops) |
| LP loss, all 14 loops, conservative accounting | **85.9% lower** |
| Gas the hook adds to a swap | **14,198** |

Details, methodology and the superseded first benchmark: [docs/RESULTS.md](docs/RESULTS.md).

---

## The problem

When an asset's price moves on one venue, every other pool still quotes the old price for a few
seconds. Arbitrageurs buy from the stale pool and sell at the new price; their profit comes straight
out of the pool's liquidity providers. This is **loss-versus-rebalancing (LVR)**, one of the main
reasons passive LPs lose money even while earning fees. A flat 0.30% fee can't respond to it: on a
2% move, the arbitrageur keeps most of the gap.

Every arbitrage entry in this track is on the taking side of that trade. FeeReflex is the defence.

## The solution

1. A **reactive contract on Lasna** watches a lead Uniswap v4 pool on Base Sepolia and our pool on
   Unichain Sepolia, and decides when the gap is worth a callback (threshold, de-duplication of
   Base's 5 blocks/s, refresh, drift correction).
2. Reactive calls back into a **Uniswap v4 hook on Unichain** with the true price, typically 2 s
   after the Base swap's block.
3. On every swap the hook checks direction against that reference:
   - **toward the true price (arbitrage)**: fee = `base + 60% × (gap − base)`, capped at 5%;
   - **away from it (normal users)**: the normal 0.30%.

Arbitrage still corrects the price down to the normal fee band, so traders get the same prices.
The arbitrageur just hands LPs most of what it would have taken.

```mermaid
sequenceDiagram
    participant B as Base Sepolia<br/>lead v4 pool
    participant R as Reactive Lasna<br/>FeeReflexReactive
    participant U as Unichain Sepolia<br/>v4 pool + FeeReflexHook
    participant A as Arbitrageur
    B->>R: Swap event (price moved)
    Note over R: mirrors both prices<br/>gap ≥ 30 bps? not a duplicate?
    R->>U: callback via Reactive proxy: setReference(true price)
    A->>U: swap toward the true price
    Note over U: beforeSwap: arbitrage direction<br/>fee = base + 60% × (gap − base)
    U-->>A: price corrected, LPs paid
    U->>R: ReferenceSet (confirmation)
```

Full component map, decision rule and fail-safes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Why it needs Reactive Omni

The fee only helps if it lands before the arbitrage. With Omni's ~1 s blocks the measured loop is
2 s by chain time; in the corrected live run, every arbitrage our public-RPC bot sent 0–2 s after
seeing the Base receipt executed **after** the reference landed (6/6). In a fork rehearsal with a
*simulated* legacy-speed (~7 s) react leg, no arbitrageur in the 0–9 s sweep paid the higher fee
(0/12). That rehearsal is a simulation and is labelled as one in `results/`.

## Deployed contracts (testnet)

| Contract | Chain | Address |
|---|---|---|
| FeeReflexReactive | Reactive Lasna (5318007) | [`0xb313C579ba754C1d04046Bd9c47eDdD88daa2eA4`](https://lasna.reactscan.net/address/0xb313C579ba754C1d04046Bd9c47eDdD88daa2eA4) |
| FeeReflexHook | Unichain Sepolia (1301) | [`0x5323057F37Af59216D7de5CA7c3e965c57f8A080`](https://sepolia.uniscan.xyz/address/0x5323057F37Af59216D7de5CA7c3e965c57f8A080) |
| Guarded pool (PoolId) | Unichain Sepolia | `0x1e718e93d536b597e4134dbb9eb6010d8904d4377be6f4287413109b0a273197` |
| Control pool (PoolId) | Unichain Sepolia | `0xec1871fc64f4af562778c9b10d30432f083779b63f27b9aef4071bf9d886e952` |
| Lead pool (PoolId) | Base Sepolia (84532) | `0x33d3ba4ccca57ab35dace2e36b2186d94853af958311ff9d6bc4fd8d6bed3d00` |

One full loop on-chain: Base [`0x2e2cb5b9…6211`](https://sepolia.basescan.org/tx/0x2e2cb5b9393511471bd92d229495140ba3edb858da92add708bd88dfb2fc6211) →
Lasna [`0xde5e9840…a300`](https://lasna.reactscan.net/tx/0xde5e984017c9797c14b379acf076c0826c120786e88a751216c828eb37fda300) →
Unichain [`0x7a9dba52…c3ae`](https://sepolia.uniscan.xyz/tx/0x7a9dba5261d9166229f8112d848a087f1379b6bf27786f2e4fe65872aebdc3ae).
All 14 benchmark loops with their hashes: [results/SUMMARY-live-corrected-final.md](results/SUMMARY-live-corrected-final.md).

## Results

From the corrected live benchmark ([docs/RESULTS.md](docs/RESULTS.md)). Each loop: 2% shock on Base,
then a rational arbitrageur trades the guarded pool *and* an identical plain 0.30% control pool after
the same delay, until neither is profitable.

| Arbitrageur sends after | loops | paid FeeReflex fee | LP loss reduction |
|---|---|---|---|
| 0–2 s | 6 | 6/6 | 100% conservative (every one sized its trade for 0.30%, paid more and lost money) |
| 4–10 s | 8 | 8/8 | **75.2–75.5%** |

**Independent checks:** 70 recorded transactions re-fetched from all three chains (all succeeded,
blocks and targets match; every callback sent by Reactive's deliverer, not us). A separate audit
rebuilt the savings from 100 raw PoolManager swap events and matched the benchmark to the wei in
14/14 loops. The 75% agrees with the deterministic Foundry test (76%) and the fork rehearsal (75%).

Gas (live, p50): `react()` 106,088 on Lasna · callback tx 80,863 on Unichain · hook overhead 14,198 per swap.

## Run it

```bash
git clone --recursive https://github.com/parthpawarsnap11-create/feereflex && cd feereflex
forge test -vv --no-dynamic-test-linking          # 52 tests, 98% line coverage on src/
```

Requires [Foundry](https://getfoundry.sh). Two compiler versions are picked automatically (Uniswap's
PoolManager is pinned to 0.8.26, reactive-lib-omni needs ≥ 0.8.29; see `foundry.toml`).

Deploy everything and benchmark (needs a funded throwaway testnet wallet, see [docs/YOUR-TASKS.md](docs/YOUR-TASKS.md)):

```bash
./script/deploy-all.sh         # Base → Unichain (mined hook address) → Lasna → wire, then health check
./script/verify.sh             # Sourcify source verification on all three chains
cd bench && npm install
node run.ts --delays 0,2000,4000,6000,10000 --repeat 4 && node summary.ts
node verify-results.ts <results.json> && node audit-savings.ts <results.json>
```

Everything can be rehearsed for free first on local forks of the three real chains ([lesson 6](docs/learn/06-deploy.md)).

## Engineering notes

| Decision | Why |
|---|---|
| Fee = `base + c × (gap − base)`, not `c × gap` | arbitrage stays profitable down to the normal band, so price accuracy is unchanged (fuzz-proved) |
| Direction-aware, per-swap fee override | normal users never pay more for trading against the move |
| Reactive decides *when*, hook decides *how much* | only Lasna sees both chains; only the hook sees the live price at swap time |
| Push before our pool's price is known | otherwise the first move after deployment is ignored (caught in a fork rehearsal) |
| Immutable config, packed state on Lasna | `react()` is paid in REACT on every event: −28% gas per non-pushing event |
| References expire (60 s), ignore > 10% gaps, cap at 5% | fail-safe to a normal pool; resists a manipulated lead pool |
| Owner passed explicitly, hook deployed via CREATE2 factory | `msg.sender` would be the factory; address mined for v4 permission bits |

## Limitations

- Testnet only, no third-party audit. Owner is a single EOA.
- We control both pools and the test arbitrageur. The lead pool is thin; production needs a deep or aggregated lead venue (thin pools make the 10% fail-open a way to switch the guard off).
- An arbitrageur faster than the loop (co-located, watching Base directly) pays the base fee. Our public-RPC bot never beat the loop in the corrected run; that says nothing about co-located bots.
- During the window, a normal user trading in the arbitrage direction also pays the higher fee (≤ 5%, ≤ 60 s).
- Every guarded-pool swap triggers a paid `react()`; swap spam can drain the reactive contract's REACT (fail-safe to base fee). Fix noted in [docs/SECURITY.md](docs/SECURITY.md) (F1).
- 14 corrected live loops (stopped by choice when testnet funds ran low); a first 24-loop run is superseded because of a benchmark bug, explained in [docs/RESULTS.md](docs/RESULTS.md).
- Oracle-driven dynamic fees against LVR are an active research area; FeeReflex's contribution is a keeperless, cross-chain, seconds-scale trigger on Reactive Omni with live measurements.

## Repository map

| Path | What |
|---|---|
| `src/` | `FeeReflexHook.sol` (v4 hook), `FeeReflexReactive.sol` (Lasna), `libraries/FeeMath.sol` |
| `test/` | unit, fuzz, gas and economic A/B tests against a real v4 PoolManager |
| `script/` | hook address miner, per-chain deploy scripts, `deploy-all.sh`, `verify.sh` |
| `bench/` | live benchmark, summary, on-chain verification and savings audit, health check, local Reactive stand-in for rehearsals |
| `results/` | raw benchmark data (JSON with every tx hash), summaries, audit; `superseded/` keeps the flawed first run |
| `deployments/`, `broadcast/` | deployed addresses and Foundry's deployment transaction records |
| `docs/` | [RESULTS](docs/RESULTS.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [SECURITY](docs/SECURITY.md) · [JUDGE-QA](docs/JUDGE-QA.md) · [SUBMISSION](docs/SUBMISSION.md) · [DEMO-SCRIPT](docs/DEMO-SCRIPT.md) · [lessons](docs/learn/README.md) |

## License

MIT
