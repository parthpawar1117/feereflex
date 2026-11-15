# Lesson 4: FeeReflex design decisions, and the mistake we caught

Every rule in the contracts exists for a reason. This lesson walks through them, including one bug
in the first version of the fee formula that the tests exposed.

## 1. The fee formula, and how version 1 was wrong

**Version 1** charged toxic swaps `base + 60% × gap`. It looked reasonable, and the first test
said LPs keep 88% of what they'd lose. Then we did the economics properly.

An arbitrageur only trades while the gap is bigger than the fee. With version 1:

```
gap > 0.30% + 0.6 × gap   ⇔   0.4 × gap > 0.30%   ⇔   gap > 0.75%
```

So arbitrage **stops at a 0.75% gap**, and the pool sits 0.75% away from the true price until the
reference expires. Normal traders get bad prices for up to a minute, and when the reference expires
the arbitrageur takes the rest at the cheap base fee. The test had stopped counting at that point,
so 88% was **overstated**.

**Version 2** charges only on the part of the gap above the normal fee band:

```
fee = base + c × (gap − base)
arb trades while  gap > base + c × (gap − base)  ⇔  (1 − c)(gap − base) > 0  ⇔  gap > base
```

Now arbitrage closes the gap down to the normal 0.30% band, exactly like a plain pool. Price
accuracy is unchanged, and LPs keep `c` of everything above the band. The test now counts every
round, including after expiry, and checks both pools end at the same price. The honest result is
**76%**.

> Interview tip: this is a great story. "My first formula looked right, the test passed, but when I
> derived the arbitrageur's stopping condition I found it left the pool mispriced. I fixed the
> formula and the test." It shows you check your own results.

The property is proven by a fuzz test: `testFuzz_arbStillClosesGapDownToBaseBand`.

## 2. Direction-aware fees

A swap moving our price **toward** the reference is what an arbitrageur does. A swap moving it
**away** can't be profiting from our staleness. So only the first kind pays extra. Normal users
trading against the move pay the usual fee, or rather they're doing the pool a favour.

Honest caveat: a normal user who happens to trade in the same direction as the arbitrageur during
those seconds also pays the higher fee. That's inherent: on-chain, a swap can't be told apart by
who sent it.

## 3. Who decides what

| Decision | Made by | Why there |
|---|---|---|
| *When* to send a new reference | Reactive contract | It sees both chains' prices and the history of what it sent |
| *How much* to charge a swap | Hook | Only the hook sees the live pool price at swap time |

This split is also what the judges score under **Integration**: the reactive contract holds state
and makes real decisions, it isn't a pipe.

## 4. The reactive decision rule (`_maybePush`)

- **Need both prices** before doing anything.
- **Gap opened** (≥ `triggerGapBps`, 30 bps): push a reference.
- **De-duplicate**: Base makes 5 blocks a second. Without this, a busy pool would trigger a paid
  callback per swap. We skip if we sent a similar reference recently.
- **Drift**: if the lead price moved ≥ `resendDeltaBps` away from what the hook holds, update
  it, *including when the price moves back*. Otherwise the hook would keep charging for a gap that
  no longer exists.
- **Refresh** before the hook's 60 s TTL expires if the gap is still open.

## 5. Fail-safe, not fail-stuck

References expire (`refTtl`, 60 s). If Reactive stops, runs out of funds, or we have a bug on the
Lasna side, the pool degrades into an ordinary 0.30% pool. It never gets stuck charging 5%.

## 6. Small things that show care

| Rule | Why |
|---|---|
| Timestamps, not block numbers | Base makes 5 blocks/s; the hackathon rules require it |
| Ignore out-of-order callbacks | Callbacks are separate transactions and can land in any order |
| Refuse static-fee pools | The fee override would be silently ignored |
| `maxFee` cap (5%) | A bad reference can never make the pool unusable |
| `minGapBps` (10 bps) | Don't react to rounding noise |
| `setReactive` only once | The authentication can't be changed later by a compromised owner key |
| `maxTrustedGapBps` (10%) | A gap that large in seconds is more likely a manipulated thin lead pool than a real move. Fail open: charge the base fee. See [SECURITY.md](../SECURITY.md) |
| Owner passed to the constructor | Deploying through the CREATE2 factory makes `msg.sender` the factory (lesson 6) |

## 7. Stage-2 review: what changed after reading the code like a judge

| Change | Why | Evidence |
|---|---|---|
| Reactive config moved to `immutable`s, hot state packed | every `react()` is paid in REACT; reading 9 cold storage slots per event was waste | `test_gas_react`: 59,138 → 42,623 gas per non-pushing event (−28%) |
| Push even when our own pool's price is unknown | right after deployment nobody has swapped on the guarded pool, so the first lead move was silently ignored (found in the fork rehearsal) | `test_firstLeadMovePushesBeforeGuardedPriceKnown` |
| Guarded-pool swaps re-arm an expired reference | normal user flow can push our pool away from the true price after a reference has expired | `test_guardedSwapReArmsExpiredReference` |
| Distrust implausible gaps | manipulation resistance | `test_implausibleGap_isDistrusted` |

## Check yourself

1. With `c = 60%` and base 0.30%, what fee does a toxic swap pay on a 1.30% gap?
2. Why does version 2 not hurt price accuracy?
3. What happens if the lead price spikes 2% and then returns to normal 3 seconds later?

<details><summary>Answers</summary>

1. 0.30% + 0.6 × (1.30% − 0.30%) = 0.90%.
2. Arbitrage stays profitable down to the same band as a normal pool (`gap > base`).
3. The reactive contract pushes a 2% reference, then sees the drift back and pushes the normal
   price, so the hook stops treating that direction as toxic.
</details>
