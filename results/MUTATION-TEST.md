# Do the tests notice a broken safety guard?

**36 of 36 broken guards were caught.** Made by `bench/mutation-test.ts`.

For each guard, the script breaks it in a temporary copy of the contracts and runs every contract test. "Caught" means at
least one test fails. We chose the list by hand, so it covers the guards we know about, not every possible bug.

| # | Contract | Guard | Result | First test that failed |
|---|---|---|---|---|
| 1 | `FeeReflexHook.sol` | only the callback proxy can set a reference | caught | `test_onlyCallbackProxy` |
| 2 | `FeeReflexHook.sol` | only our reactive contract can set a reference | caught | `test_onlyOurReactiveContract` |
| 3 | `FeeReflexHook.sol` | only the PoolManager can call the hook | caught | `test_hookEntryPointsOnlyCallableByPoolManager` |
| 4 | `FeeReflexHook.sol` | only the owner can set the reactive contract | caught | `test_onlyOwnerCanSetReactive` |
| 5 | `FeeReflexHook.sol` | the reactive contract can be set only once | caught | `test_setReactiveOnlyOnce` |
| 6 | `FeeReflexHook.sol` | the reactive contract can't be the zero address | caught | `test_reactiveCannotBeZero` |
| 7 | `FeeReflexHook.sol` | only the owner can change the settings | caught | `test_onlyOwnerCanConfigure` |
| 8 | `FeeReflexHook.sol` | only the callback proxy can collect payment | caught | `test_onlyCallbackProxyCanCollectPayment` |
| 9 | `FeeReflexHook.sol` | only the owner can withdraw | caught | `test_onlyOwnerCanWithdraw` |
| 10 | `FeeReflexReactive.sol` | only Reactive's system contract can call react() | caught | `test_onlySystemCanCallReact` |
| 11 | `FeeReflexHook.sol` | the base fee can't be above the maximum fee | caught | `test_rejectsBadConfig` |
| 12 | `FeeReflexHook.sol` | the maximum fee can't be above 10% | caught | `test_rejectsMaxFeeAboveTenPercent` |
| 13 | `FeeReflexHook.sol` | the captured share can't be above 100% | caught | `test_rejectsCaptureAboveHundredPercent` |
| 14 | `FeeReflexHook.sol` | the lifetime can't be zero | caught | `test_rejectsZeroLifetime` |
| 15 | `FeeReflexHook.sol` | the trusted gap must be above the minimum gap | caught | `test_rejectsBadConfig` |
| 16 | `FeeReflexHook.sol` | the pool must use a dynamic fee | caught | `test_rejectsStaticFeePool` |
| 17 | `FeeReflexHook.sol` | an older price can't replace a newer one | caught | `test_outOfOrderCallbackIgnored` |
| 18 | `FeeReflexHook.sol` | a reference expires | caught | `test_referenceExpires` |
| 19 | `FeeReflexHook.sol` | small gaps pay the base fee | caught | `test_tinyGap_isIgnored` |
| 20 | `FeeReflexHook.sol` | gaps too large to trust pay the base fee | caught | `test_implausibleGap_isDistrusted` |
| 21 | `FeeReflexHook.sol` | trades in the other direction pay the base fee | caught | `test_swapAwayFromReference_paysBaseFee` |
| 22 | `FeeMath.sol` | the fee is capped | caught | `testFuzz_toxicFee_bounded_monotonic` |
| 23 | `FeeMath.sol` | the fee never drops below the base fee | caught | `testFuzz_arbStillClosesGapDownToBaseBand` |
| 24 | `FeeMath.sol` | an extreme price ratio is clamped | caught | `testFuzz_gapBps_neverRevertsAndIsZeroOnlyWhenEqual` |
| 25 | `FeeReflexReactive.sol` | lead prices come only from the lead chain | caught | `test_ignoresOtherPoolsAndChains` |
| 26 | `FeeReflexReactive.sol` | lead prices come only from the lead PoolManager | caught | `test_leadPriceNeedsTheRightChainManagerAndPool` |
| 27 | `FeeReflexReactive.sol` | lead prices come only from the lead pool | caught | `test_ignoresOtherPoolsAndChains` |
| 28 | `FeeReflexReactive.sol` | our pool's prices come only from its chain | caught | `test_guardedPriceNeedsTheRightChainManagerAndPool` |
| 29 | `FeeReflexReactive.sol` | our pool's prices come only from its PoolManager | caught | `test_guardedPriceNeedsTheRightChainManagerAndPool` |
| 30 | `FeeReflexReactive.sol` | our pool's prices come only from our pool | caught | `test_guardedPriceNeedsTheRightChainManagerAndPool` |
| 31 | `FeeReflexReactive.sol` | confirmations come only from our hook | caught | `test_confirmationFromAnotherContractIsIgnored` |
| 32 | `FeeReflexReactive.sol` | confirmations come only from our hook's chain | caught | `test_confirmationFromAnotherChainIsIgnored` |
| 33 | `FeeReflexReactive.sol` | a drifted reference is corrected | caught | `test_furtherMoveUpdatesReference` |
| 34 | `FeeReflexReactive.sol` | a fresh reference isn't sent again | caught | `test_burstOfSwapsSendsOneCallback` |
| 35 | `FeeReflexReactive.sol` | small gaps don't cost a callback | caught | `test_smallGapDoesNothing` |
| 36 | `FeeReflexReactive.sol` | the first move is sent before our pool's price is known | caught | `test_firstLeadMovePushesBeforeGuardedPriceKnown` |
