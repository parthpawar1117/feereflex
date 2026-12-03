# Threat model

What can go wrong with FeeReflex, who could cause it, and what limits the damage. Written as a
reviewer would read the code; every mitigation points at the line or test that enforces it.

## The current version (`FeeReflexHold*`)

The first version's risks below still apply, except where this table says something else. This is a self-review, not an audit.

| Risk | What limits it | Test or evidence |
|---|---|---|
| A bot adds liquidity, collects its own late fee and leaves, in one transaction | LPs are paid only inside Reactive's callback, which a bot can't call. A bot can still be an LP when the callback lands, but then it takes an LP's risk | `_payLPs`, guard check |
| A stolen owner key changes the rules | All settings are immutable. The owner can connect the reactive contract once and withdraw the ETH that pays for callbacks (then holds are refunded) | no setter in the code |
| Settling breaks a warning | The price is saved first, and settling runs in a `try` | guard check |
| A blocked token recipient stops everybody behind them | They get a claim instead of tokens | guard check |
| An honest trader is charged | At most 0.10%. It can happen when they trade in the same direction within about 1 s before the move | 1 of 31 live, 0.5% in the replay |
| A manipulated lead pool | The late fee is at most 0.10%, and gaps above 10% are ignored. The fee at once is still at most 5% for 60 s | same rule as the first version |
| A bot splits its trade, or sends many small swaps to delay settling | Each swap settles up to 2 old holds and adds 1, so the queue shrinks | `SETTLE_PER_SWAP` |
| Refunds go to the wrong address | The trader can name it in `hookData`. Otherwise the hook asks the router for `msgSender()`, and then uses the caller. **A router that has no `msgSender()` and forwards no `hookData` would receive the refund itself** | `_trader` |
| Swap spam drains the reactive contract's REACT (F1) | Not fixed. Holds are refunded and the pool is a normal 0.30% pool | `bench/status-hold.ts` shows the balance |
| A wrong clock | Base's block times are calculated. If Base changes its 200 ms blocks, the hook has to be redeployed | `bench/clock-lag.ts` |

# The first version

## Trust assumptions

| Component | We trust it to | If it fails |
|---|---|---|
| Uniswap v4 PoolManager | run hooks as specified | out of scope (core protocol) |
| Reactive Network + callback proxy | deliver logs to `react()` and callbacks faithfully, inject the true sender | references stop or arrive late: pool falls back to base fee after `refTtl` |
| Lead pool price | reflect the market | see "lead price manipulation" below |
| Hook owner key | set config, withdraw hook ETH | can change fee parameters (bounded, see below); **cannot** change which reactive contract is trusted |

## Attacks and failure modes

### 1. Fake callbacks
*Anyone calls `setReference` with a price of their choosing.*
Blocked twice: `msg.sender` must be the Unichain callback proxy, and the first argument (overwritten
by the proxy with the requesting reactive contract's address) must equal our reactive contract.
Tests: `test_onlyCallbackProxy`, `test_onlyOurReactiveContract`. The trusted reactive address is set
once and can't be changed (`test_setReactiveOnlyOnce`), so a stolen owner key can't redirect it.

### 2. Lead price manipulation
*An attacker moves a thin lead pool far from the market to make our hook charge one direction a
high fee.*
- Cost: the attacker pays the manipulation trade on the lead pool and is arbitraged back.
- Effect is bounded: fee ≤ `maxFee` (5%); references expire after `refTtl` (60 s); when the lead
  price returns, the reactive contract pushes the correction (drift rule,
  `test_priceMovingBackUpdatesReference`).
- **Gaps beyond `maxTrustedGapBps` (10%) are ignored**: such a reference is treated as untrusted and
  every swap pays the base fee (`test_implausibleGap_isDistrusted`). We fail open on purpose: a
  false "toxic" signal hurts real users, while ignoring a genuine 10%+ move just reverts to today's
  status quo for LPs.
- Production note: use a deep lead venue (or a median of several) rather than a thin test pool.

### 3. The race window
*A fast arbitrageur trades before the reference lands.*
Not an attack, a limit: the loop takes seconds (measured by the benchmark), and anyone watching the
lead chain directly can act in one Unichain block. FeeReflex captures arbitrageurs slower than the
loop, which is why Reactive Omni's ~1 s blocks matter. The benchmark measures this window
(LP savings per arbitrageur delay) instead of claiming it away.

### 4. Out-of-order or replayed callbacks
Callbacks are independent transactions. A late callback carrying an older lead observation is
ignored (`originBlock` check, `test_outOfOrderCallbackIgnored`). Replaying the same callback just
re-sets the same reference.

### 5. Collateral damage to normal users
- Swaps moving the price *away* from the reference always pay the base fee
  (`test_swapAwayFromReference_paysBaseFee`).
- Swaps *toward* it during the window pay more, whoever sends them; on-chain, an arbitrageur and an
  unlucky user in the same direction are indistinguishable. Bounded by `maxFee` and the window.
- Price accuracy is unchanged: arbitrage stays profitable down to the normal fee band
  (`testFuzz_arbStillClosesGapDownToBaseBand`, `test_LPsKeepMoreOfTheGap` checks both pools end at
  the same price).

### 6. Stuck or misconfigured pool
- References expire, so the pool can't get stuck charging high fees (`test_referenceExpires`).
- Config is validated (`_setConfig`: base ≤ max ≤ 10%, capture ≤ 100%, TTL > 0, trusted gap >
  noise floor; `test_rejectsBadConfig`); only the owner can change it (`test_onlyOwnerCanConfigure`).
- Static-fee pools can't use the hook (their fee override would be silently ignored;
  `test_rejectsStaticFeePool`).
- A hook deployed at an address with the wrong permission bits reverts in its constructor
  (`test_hookAtWrongAddress_reverts`).

### 7. Reactive contract runs out of funds
Callback requests fail and debt accrues; the hook's references expire and the pool behaves like a
normal 0.30% pool. `bench/status.ts` reports both balances; `coverDebt()` exists on both contracts.

### 8. Gas griefing via event spam
Every lead swap triggers a paid `react()` on Lasna. Cost per non-pushing event is ~42.6k gas
(measured, `test_gas_react`), and de-duplication keeps callbacks rare
(`test_burstOfSwapsSendsOneCallback`). An attacker spamming the lead pool pays Base gas per swap
to drain lREACT slowly; mitigation is funding headroom and monitoring (status script).

## Final review findings (2026-11-15, after the live benchmark)

Self-review, not a third-party audit. Contract source is frozen (deployed and verified exact-match),
so findings are documented, not patched; "fix" describes what a redeploy would change.

| # | Severity | Finding | Evidence | Fix in a redeploy |
|---|---|---|---|---|
| F1 | Medium (economic) | **Every guarded-pool swap triggers a paid `react()` on Lasna** (subscription 2). A loop with 9 clean-up swaps cost ≈ 0.2 lREACT vs ≈ 0.05 without. Someone spamming tiny swaps on the guarded pool pays Unichain gas (cheap) to burn the reactive contract's REACT; when it runs out, references stop and the pool falls back to the base fee (fail-safe, but the guard is off). | live corrected run, contract balance per loop | drop the guarded-swap subscription and re-arm only on lead events + refresh, or rate-limit re-arm in `react()` |
| F2 | Low | The 10% "untrusted gap" fail-open can be used to *switch the guard off* by pushing the lead pool > 10% away. On a deep lead venue that is expensive; on our thin test pool it is cheap. | `quoteFee` | use a deep or aggregated lead venue; consider capping instead of ignoring |
| F3 | Low | `refTtl` is owner-changeable on the hook but `refTtlSeconds` is immutable on the reactive contract; changing one without redeploying the other desynchronises refresh timing. | `setConfig`, constructor | read TTL from one source or validate in `setConfig` |
| F4 | Info | Owner is one EOA and can `withdraw` the hook's callback funding, which stops callbacks (fail-safe to base fee). | `withdraw` | multisig + timelock |
| F5 | Info | During the window, a normal user trading in the arbitrage direction also pays the higher fee (≤ 5%). On-chain the two are indistinguishable. | design | inherent; bounded by cap and TTL |
| F6 | Info | The hook adds 14,198 gas to every swap on the guarded pool, paid by all traders. | live gas table | event emission could be dropped in production (`FeeApplied` is for analytics) |
| F7 | Info | An arbitrageur faster than the loop (co-located, watching Base directly) pays only the base fee. The benchmark's public-RPC bot never beat the loop in the corrected run (0/6 at 0–2 s); in superseded run v1 (timing still valid) 2 of 4 zero-delay trades did. Neither is evidence about real bots. The mainnet replay is: in the two pools tested, the median losing trade came 0.4 s and 0.6 s after the Base move. | RESULTS §1, §7 | inherent: a few-second loop narrows the window, it does not close it |

Benchmark/tooling issues found and handled (no contract impact):
- Stale reads from load-balanced public RPCs made clean-up revert and stop early (benchmark v1,
  superseded). Fixed by pinning reads to our latest receipt's block; 72 clean-up swaps, 0 reverts after.
- The intentional stop of the corrected run landed 11 s into loop 14 instead of between loops; that
  loop is excluded and documented (`results/INCOMPLETE-loop-14.md`).

No critical or high findings. No reentrancy surface (the hook makes no external calls except the
read-only `getSlot0` and ETH transfers restricted to the proxy/owner); all state-changing entry points
are access-controlled and tested (98% line coverage on `src/`).

**Guard check (2026-12-03).** `bench/mutation-test.ts` breaks 36 guards one at a time and runs every contract test. The
first run caught 26: 10 guards were in the contracts but untested, including the owner check on `setReactive`. We added 8
tests, and all 36 are now caught ([results](../results/MUTATION-TEST.md)). The contracts didn't change.

## Out of scope / not done
- No third-party audit. Testnet only.
- Owner is a single EOA; production would use a multisig / timelock for `setConfig`.
- Single lead venue; production would aggregate venues.
