# Architecture

## The current version: charging a swap after it happened

`FeeReflexHoldReactive` and `FeeReflexHoldHook` keep everything described under "The first version" below and add four things.

| Step | What happens | Code |
|---|---|---|
| **Hold** | After each swap, 0.10% of the side the trader didn't fix stays in the hook for 6 s, as a claim inside the PoolManager. The hook saves the pool's price from before the swap and the fee that was paid | [`afterSwap`](../src/FeeReflexHoldHook.sol#L318) |
| **Remember** | Each callback saves the Base price, when Base made it, and when it landed. It costs one storage slot | [`setReference`](../src/FeeReflexHoldHook.sol#L221) |
| **Settle** | After 6 s, the newest price that Base made no later than the swap decides, if it landed within the 6 s. The hook calculates the fee that price would have set. If it is higher than the fee paid, the difference is taken from the 0.10%. The rest is refunded | [`_lateFee`](../src/FeeReflexHoldHook.sol#L442) |
| **Pay LPs** | Late fees go to the LPs inside the next Reactive callback, and never in a transaction a bot controls | [`_payLPs`](../src/FeeReflexHoldHook.sol#L462) |

**Who settles?** The next swap settles up to 2 old holds, each callback settles up to 2, and anyone can call `settle`. Holds are
settled in order.

**When did Base make the price?** Reactive's log record has no timestamp. Base Sepolia makes a block exactly every 200 ms, so the
hook calculates the time from the block number. Unichain's blocks appear more than a second after the time they carry, so the hook
allows for 1 s.

**Logs in the wrong order.** A bot's trade on Unichain can reach Lasna before the Base move that caused it. The gap then looks
closed. The reactive contract keeps our pool's price from before the last 6 to 12 s of trades and uses the larger gap
([`_rememberPrice`](../src/FeeReflexHoldReactive.sol#L172)).

| Failure | Result |
|---|---|
| Reactive stops, or the price lands after 6 s | every hold is refunded |
| Settling fails inside a callback | the price is still saved, and anyone can settle later |
| A token refuses to pay a trader | the trader gets a claim in the PoolManager, and the others aren't blocked |
| The owner's key is stolen | the thief can take the ETH that pays for callbacks. Settings and held shares can't be touched |

| Contract | Chain | Address |
|---|---|---|
| `FeeReflexHoldReactive` | Lasna | `0x88aA0E9F2DDd698B0361f1d98d250285aB8167Aa` |
| `FeeReflexHoldHook` | Unichain Sepolia | `0xFFB7f19b5cC66fF8DcE89451C285C6Efe4F220C4` |

# The first version

The rest of this page describes `FeeReflexReactive` and `FeeReflexHook`. They only raise the fee when the warning arrives. They are
still deployed.

## One sentence

A reactive contract on Lasna turns a price move on Base Sepolia into a reference price inside a
Uniswap v4 hook on Unichain Sepolia; the hook then charges arbitrage (and only arbitrage) a fee that
hands most of the stale-price gap to LPs.

## Components

```mermaid
flowchart LR
  subgraph Base["Base Sepolia (origin)"]
    LP["Lead pool<br/>Uniswap v4, 0.30%"]
  end
  subgraph Lasna["Reactive Lasna"]
    RC["FeeReflexReactive<br/>mirrors both prices<br/>decides when to push"]
  end
  subgraph Uni["Unichain Sepolia (destination)"]
    PX["Reactive callback proxy"]
    H["FeeReflexHook<br/>stores reference<br/>prices each swap"]
    GP["Guarded pool<br/>v4, dynamic fee"]
    CP["Control pool<br/>v4, 0.30% (benchmark only)"]
  end
  LP -- "Swap event (topic1 = lead PoolId)" --> RC
  GP -- "Swap event (topic1 = guarded PoolId)" --> RC
  H -- "ReferenceSet event (confirmation)" --> RC
  RC -- "requestCallbackV_1_0" --> PX
  PX -- "setReference(rvmId injected)" --> H
  GP -- "beforeSwap" --> H
```

| Component | Chain | Address | Role |
|---|---|---|---|
| `FeeReflexReactive` | Lasna 5318007 | `0xb313C579ba754C1d04046Bd9c47eDdD88daa2eA4` | subscriptions, decision rule, callback requests |
| `FeeReflexHook` | Unichain Sepolia 1301 | `0x5323057F37Af59216D7de5CA7c3e965c57f8A080` | authenticates callbacks, stores the reference, sets each swap's fee |
| Guarded pool | Unichain Sepolia | PoolId `0x1e718e93…3197` | dynamic-fee v4 pool using the hook |
| Control pool | Unichain Sepolia | PoolId `0xec1871fc…e952` | identical plain pool, for A/B measurement only |
| Lead pool | Base Sepolia 84532 | PoolId `0x33d3ba4c…3d00` | where the price moves first |
| v4 PoolManager | both | `0x00B036B5…62AC` / `0x05E73354…3408` | official Uniswap deployments |

## The loop

1. **Origin.** A swap on the Base lead pool makes the v4 PoolManager emit `Swap(id, …, sqrtPriceX96, …)`.
2. **React (Lasna).** Reactive delivers the log to `react()`. The contract converts the price to the
   guarded pool's token order (`leadInverted`), stores it, and runs `_maybePush`:
   - push if the hook's live reference has drifted ≥ 10 bps from the lead (including drift *back*);
   - else push if the pools differ by ≥ 30 bps and no fresh reference exists;
   - push even when our pool's price is still unknown (first move after deployment);
   - otherwise do nothing, which is what keeps Base's 5 blocks/s from becoming 5 callbacks/s.
3. **Callback (Unichain).** Reactive's proxy calls `setReference(rvmId, poolId, price, originBlock, ts)`.
   The hook accepts it only if `msg.sender` is the proxy **and** `rvmId` (overwritten by the proxy)
   is our reactive contract, and ignores observations older than the one it holds.
4. **Enforce (every swap).** `beforeSwap` reads the live pool price and the reference:
   - swap moves the price toward the reference (arbitrage): fee = `base + 60% × (gap − base)`, capped at 5%;
   - swap in the other direction, gap < 10 bps, gap > 10% (untrusted), or reference older than 60 s: base fee.
   The fee is returned with `OVERRIDE_FEE_FLAG`, so it applies to that swap only.
5. **Confirm.** The hook's `ReferenceSet` event flows back to the reactive contract (`confirmedRef`).

## Why the work is split this way

| Decision | Made by | Because |
|---|---|---|
| *When* a callback is worth paying for | reactive contract | it is the only place that sees both chains and what it already sent |
| *How much* a swap pays | hook | only the hook sees the live pool price at swap time |

## Why the fee formula is `base + c × (gap − base)`

An arbitrageur trades while `gap > fee`. With this fee that reduces to `gap > base`, the same
condition as a plain pool: arbitrage still closes the price down to the normal band, so traders get
the same prices, and LPs keep `c` of everything above the band. Charging `c × gap` instead would stop
arbitrage at `base / (1 − c)` (0.75% for c = 60%) and leave the pool mispriced. Proven by
`testFuzz_arbStillClosesGapDownToBaseBand`.

## Fail-safe behaviour

| Failure | Result |
|---|---|
| Reactive stops / runs out of funds | references expire after 60 s → normal 0.30% pool |
| Callback arrives late or out of order | older `originBlock` ignored |
| Manipulated lead pool (> 10% gap) | treated as untrusted → base fee |
| Wrong hook address bits | constructor reverts (`validateHookPermissions`) |
| Static-fee pool tries to use the hook | `beforeInitialize` reverts |

## Gas and cost (measured live, corrected run)

Hook overhead per swap 14,198 gas · callback tx 80,863 gas on Unichain · `react()` 106,088 gas on
Lasna (≈ 0.0106 lREACT at 100 gwei). See [RESULTS.md](RESULTS.md).
