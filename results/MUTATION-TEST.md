# Do the tests notice a broken safety guard?

**69 of 69 broken guards were caught.** Made by `bench/mutation-test.ts`.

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
| 37 | `FeeReflexHoldHook.sol` | only the callback proxy can send a warning | caught | `test_onlyTheProxyAndOurReactiveContractCanWarn` |
| 38 | `FeeReflexHoldHook.sol` | only our reactive contract can send a warning | caught | `test_onlyTheProxyAndOurReactiveContractCanWarn` |
| 39 | `FeeReflexHoldHook.sol` | only the PoolManager can call the hook | caught | `test_onlyThePoolManagerCanCallTheHook` |
| 40 | `FeeReflexHoldHook.sol` | only the PoolManager can use the unlock callback | caught | `test_onlyThePoolManagerCanCallTheHook` |
| 41 | `FeeReflexHoldHook.sol` | only the owner can set the reactive contract | caught | `test_reactiveContract_isSetOnceByTheOwner` |
| 42 | `FeeReflexHoldHook.sol` | the reactive contract can be set only once | caught | `test_reactiveContract_isSetOnceByTheOwner` |
| 43 | `FeeReflexHoldHook.sol` | the reactive contract can't be the zero address | caught | `test_reactiveContract_cannotBeZero` |
| 44 | `FeeReflexHoldHook.sol` | only the callback proxy can collect payment | caught | `test_payments_onlyTheProxyCollectsAndOnlyTheOwnerWithdraws` |
| 45 | `FeeReflexHoldHook.sol` | only the owner can withdraw | caught | `test_payments_onlyTheProxyCollectsAndOnlyTheOwnerWithdraws` |
| 46 | `FeeReflexHoldHook.sol` | the held share can't be above 1% | caught | `test_rejectsBadConfig` |
| 47 | `FeeReflexHoldHook.sol` | the hold can't last longer than 60 s | caught | `test_rejectsBadConfig` |
| 48 | `FeeReflexHoldHook.sol` | the clock allowance can't be above 2 s | caught | `test_rejectsABadClock` |
| 49 | `FeeReflexHoldHook.sol` | the pool must use a dynamic fee | caught | `test_pool_mustUseDynamicFeesAndErc20s` |
| 50 | `FeeReflexHoldHook.sol` | native ETH pools are refused | caught | `test_pool_mustUseDynamicFeesAndErc20s` |
| 51 | `FeeReflexHoldHook.sol` | an older price can't replace a newer one | caught | `test_olderPrice_isIgnored` |
| 52 | `FeeReflexHoldHook.sol` | a reference expires | caught | `test_fee_usesTheReferenceLikeTheFirstHook` |
| 53 | `FeeReflexHoldHook.sol` | gaps too small or too large to trust pay the base fee | caught | `test_fee_ignoresNoiseAndImplausibleGaps` |
| 54 | `FeeReflexHoldHook.sol` | trades in the other direction pay the base fee | caught | `test_fee_usesTheReferenceLikeTheFirstHook` |
| 55 | `FeeReflexHoldHook.sol` | a hold can't be settled early | caught | `test_earlyBot_paysWhenTheWarningLands` |
| 56 | `FeeReflexHoldHook.sol` | a warning that lands too late doesn't count | caught | `test_warningAfterTheHoldEnded_chargesNothing` |
| 57 | `FeeReflexHoldHook.sol` | a price made after the swap doesn't count | caught | `test_lateClock_hasALimit` |
| 58 | `FeeReflexHoldHook.sol` | warnings that landed before the swap don't count | caught | `test_oldWarning_isNotUsedAgainstALaterTrade` |
| 59 | `FeeReflexHoldHook.sol` | a trade that paid the higher fee isn't charged again | caught | `test_tradeThatPaidTheHigherFee_isNotChargedAgain` |
| 60 | `FeeReflexHoldHook.sol` | the late fee is never more than the held share | caught | `testFuzz_heldTokens_alwaysCoverWhatIsOwed` |
| 61 | `FeeReflexHoldHook.sol` | a blocked recipient can't stop the others | caught | `test_refund_aBlockedRecipientCannotStopTheOthers` |
| 62 | `FeeReflexHoldHook.sol` | settling doesn't pay LPs | caught | `test_earlyBot_paysWhenTheWarningLands` |
| 63 | `FeeReflexHoldHook.sol` | a failed settlement doesn't undo the warning | caught | `test_failedSettlement_doesNotUndoTheWarning` |
| 64 | `FeeReflexHoldHook.sol` | late fees wait while the pool has no liquidity | caught | `test_noLiquidity_endedHoldsAreStillRefunded` |
| 65 | `FeeReflexHoldReactive.sol` | only Reactive's system contract can call react() | caught | `test_onlySystemCanCallReact` |
| 66 | `FeeReflexHoldReactive.sol` | a bot's own trade can't hide the move | caught | `test_botTradeLateInAWindow_stillSendsTheWarning` |
| 67 | `FeeReflexHoldReactive.sol` | the price before recent trades is kept long enough | caught | `test_tradesAfterTheBot_dontHideTheMove` |
| 68 | `FeeReflexHoldReactive.sol` | the price before recent trades is forgotten | caught | `test_oldTrades_areForgotten` |
| 69 | `FeeReflexHoldReactive.sol` | a fresh reference isn't sent again | caught | `test_botTradeSeenFirst_stillSendsTheWarning` |
