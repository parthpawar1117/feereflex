// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {Deployers} from "v4-core/test/utils/Deployers.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {CustomRevert} from "v4-core/src/libraries/CustomRevert.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {FixedPointMathLib} from "solmate/src/utils/FixedPointMathLib.sol";
import {FeeReflexHoldHook} from "../src/FeeReflexHoldHook.sol";

/// A router that says who is using it, like Uniswap's own periphery routers.
contract RouterWithSender is PoolSwapTest {
    address public msgSender;

    constructor(IPoolManager m, address user) PoolSwapTest(m) {
        msgSender = user;
    }
}

contract FeeReflexHoldHookTest is Test, Deployers {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    address constant PROXY = address(0xC0FFEE);
    address constant REACTIVE = address(0xBEEF);
    address constant TRADER = address(0x7777);
    address constant FLAGS = address(
        uint160(
            Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
                | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG
        ) ^ (0x4444 << 144)
    );
    uint256 constant T = 1_000_000; // seconds; the lead chain's block 0 is at 0 ms and makes a block every 200 ms

    FeeReflexHoldHook hook;
    PoolKey key_;
    PoolId id;

    function defaultConfig() internal pure returns (FeeReflexHoldHook.Config memory) {
        return FeeReflexHoldHook.Config({
            baseFee: 3000,
            maxFee: 50_000,
            captureBps: 6000,
            minGapBps: 10,
            maxTrustedGapBps: 1000,
            refTtl: 60,
            holdPips: 1000,
            holdSeconds: 6
        });
    }

    uint16 swapLagMs; // 0 unless a test sets it

    function leadClock() internal view returns (FeeReflexHoldHook.LeadClock memory) {
        return FeeReflexHoldHook.LeadClock({anchorBlock: 0, anchorMs: 0, blockMs: 200, swapLagMs: swapLagMs});
    }

    function setUp() public {
        vm.warp(T);
        deployFreshManagerAndRouters();
        deployMintAndApprove2Currencies();
        deploy(defaultConfig());
        hook = FeeReflexHoldHook(payable(FLAGS));
        hook.setReactive(REACTIVE);
        (key_, id) = initPool(currency0, currency1, IHooks(FLAGS), LPFeeLibrary.DYNAMIC_FEE_FLAG, SQRT_PRICE_1_1);
        addLiquidity(1000e18);
    }

    // ------------------------------------------------------------------ helpers
    function deploy(FeeReflexHoldHook.Config memory c) internal {
        deployCodeTo(
            "FeeReflexHoldHook.sol:FeeReflexHoldHook", abi.encode(manager, PROXY, address(this), c, leadClock()), FLAGS
        );
    }

    function addLiquidity(int256 amount) internal {
        modifyLiquidityRouter.modifyLiquidity(
            key_,
            IPoolManager.ModifyLiquidityParams({tickLower: -6000, tickUpper: 6000, liquidityDelta: amount, salt: 0}),
            ZERO_BYTES
        );
    }

    function sqrtOf(uint256 priceE18) internal pure returns (uint160) {
        return uint160((uint256(SQRT_PRICE_1_1) * FixedPointMathLib.sqrt(priceE18 * 1e18)) / 1e18);
    }

    /// A warning about a price made on the lead chain at `madeAtMs`, landing at `landsAt` seconds.
    function warn(uint160 ref, uint256 madeAtMs, uint256 landsAt) internal {
        vm.warp(landsAt);
        vm.prank(PROXY);
        hook.setReference(REACTIVE, id, ref, madeAtMs / 200, landsAt);
    }

    function swapAt(uint256 t, bool zeroForOne, int256 amount, bytes memory hookData) internal returns (BalanceDelta) {
        vm.warp(t);
        return swapRouter.swap(
            key_,
            IPoolManager.SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: amount,
                sqrtPriceLimitX96: zeroForOne ? MIN_PRICE_LIMIT : MAX_PRICE_LIMIT
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            hookData
        );
    }

    /// The bot buys token0 at second `t`, and any refund goes to TRADER. Returns the amount held back.
    function buyAt(uint256 t) internal returns (uint256 held) {
        uint256 before = claims(currency0);
        swapAt(t, false, -1e18, abi.encode(TRADER));
        held = claims(currency0) - before;
        assertGt(held, 0);
    }

    function claims(Currency c) internal view returns (uint256) {
        return manager.balanceOf(address(hook), c.toId());
    }

    function refunded() internal view returns (uint256) {
        return currency0.balanceOf(TRADER);
    }

    function settleAt(uint256 t) internal returns (uint256) {
        vm.warp(t);
        return hook.settle(id, 10);
    }

    // ------------------------------------------------------------------ the hold
    function test_hold_isATenthOfAPercentOfTheOutput() public {
        BalanceDelta d = swapAt(T, false, -1e18, abi.encode(TRADER));
        uint256 held = claims(currency0);
        uint256 grossOut = uint256(uint128(d.amount0())) + held;
        assertEq(held, grossOut / 1000);
    }

    function test_hold_exactOutput_isTakenFromTheInput() public {
        BalanceDelta d = swapAt(T, false, 1e18, abi.encode(TRADER)); // receive exactly 1 token0
        assertEq(d.amount0(), 1e18);
        uint256 held = claims(currency1);
        uint256 netIn = uint256(uint128(-d.amount1())) - held;
        assertEq(held, netIn / 1000);
        settleAt(T + 7);
        assertEq(currency1.balanceOf(TRADER), held);
    }

    function test_earlyBot_paysWhenTheWarningLands() public {
        // The lead price rose 2% half a second before the trade. The warning lands 2 s after the trade.
        uint256 held = buyAt(T);
        warn(sqrtOf(1.02e18), T * 1000 - 600, T + 2);
        assertEq(settleAt(T + 7), 1);
        assertEq(refunded(), 0); // the skipped fee (1.02%) is far above the 0.10% held
        (uint128 fees0,) = hook.lateFees(id);
        assertEq(fees0, held);
    }

    function test_smallMove_takesOnlyTheSkippedFee() public {
        uint256 held = buyAt(T);
        warn(sqrtOf(1.0041e18), T * 1000 - 600, T + 2); // 40 bps: the rule asks for 0.30% + 60% of 0.10% (0.06%)
        settleAt(T + 7);
        (uint128 fees0,) = hook.lateFees(id);
        assertApproxEqAbs(fees0, held * 6 / 10, held / 10);
        assertEq(uint256(fees0) + refunded(), held);
    }

    function test_noWarning_refundsEverything() public {
        uint256 held = buyAt(T);
        settleAt(T + 7);
        assertEq(refunded(), held);
        assertEq(claims(currency0), 0);
    }

    function test_tradeBeforeTheMove_isRefunded() public {
        uint256 held = buyAt(T);
        warn(sqrtOf(1.02e18), T * 1000 + 200, T + 2); // made one lead block after the trade
        settleAt(T + 7);
        assertEq(refunded(), held);
    }

    function test_priceMadeInTheSameSecond_counts() public {
        buyAt(T);
        warn(sqrtOf(1.02e18), T * 1000, T + 2);
        settleAt(T + 7);
        assertEq(refunded(), 0);
    }

    /// Unichain blocks appear more than a second after their own timestamp. A bot that answers a Base move quickly
    /// lands in a block that says it is older than the move.
    function test_lateClock_stillCatchesAFastBot() public {
        swapLagMs = 1000;
        deploy(defaultConfig());
        buyAt(T);
        warn(sqrtOf(1.02e18), T * 1000 + 1000, T + 2);
        settleAt(T + 7);
        assertEq(refunded(), 0);
    }

    function test_lateClock_hasALimit() public {
        swapLagMs = 1000;
        deploy(defaultConfig());
        uint256 held = buyAt(T);
        warn(sqrtOf(1.02e18), T * 1000 + 1200, T + 2); // one lead block later
        settleAt(T + 7);
        assertEq(refunded(), held);
    }

    function test_rejectsABadClock() public {
        FeeReflexHoldHook.LeadClock memory c = leadClock();
        c.blockMs = 0;
        vm.expectRevert(FeeReflexHoldHook.BadConfig.selector);
        new FeeReflexHoldHook(manager, PROXY, address(this), defaultConfig(), c);
        c = leadClock();
        c.swapLagMs = 2001;
        vm.expectRevert(FeeReflexHoldHook.BadConfig.selector);
        new FeeReflexHoldHook(manager, PROXY, address(this), defaultConfig(), c);
    }

    function test_tradeAwayFromThePrice_isRefunded() public {
        uint256 held = buyAt(T);
        warn(sqrtOf(0.98e18), T * 1000 - 600, T + 2);
        settleAt(T + 7);
        assertEq(refunded(), held);
    }

    function test_warningAfterTheHoldEnded_chargesNothing() public {
        uint256 held = buyAt(T);
        warn(sqrtOf(1.02e18), T * 1000 - 600, T + 7); // this callback also settles the hold
        assertEq(refunded(), held);
    }

    function test_oldWarning_isNotUsedAgainstALaterTrade() public {
        warn(sqrtOf(1.02e18), T * 1000 - 600, T);
        uint256 held = buyAt(T + 100); // that reference has expired, and nothing newer has landed
        settleAt(T + 107);
        assertEq(refunded(), held);
    }

    function test_warningInTheLastSecond_counts() public {
        buyAt(T);
        warn(sqrtOf(1.02e18), T * 1000 - 600, T + 6);
        settleAt(T + 7);
        assertEq(refunded(), 0);
    }

    function test_newestPriceBeforeTheTrade_decides() public {
        uint256 held = buyAt(T);
        warn(sqrtOf(1.02e18), T * 1000 - 1000, T + 1);
        warn(sqrtOf(1.0e18), T * 1000 - 400, T + 2); // the price had already come back when the bot traded
        warn(sqrtOf(1.03e18), T * 1000 + 400, T + 3); // and moved again after the trade
        settleAt(T + 7);
        assertEq(refunded(), held);
    }

    function test_priceMadeAfterTheTrade_neverCounts() public {
        uint256 held = buyAt(T);
        warn(sqrtOf(1.0041e18), T * 1000 - 400, T + 2);
        warn(sqrtOf(1.05e18), T * 1000 + 400, T + 3);
        settleAt(T + 7);
        assertGt(refunded(), held * 3 / 10); // charged for the small move, not for the 5% one
    }

    function test_tradeThatPaidTheHigherFee_isNotChargedAgain() public {
        warn(sqrtOf(1.02e18), T * 1000 - 600, T);
        uint256 held = buyAt(T + 1);
        warn(sqrtOf(1.02e18), T * 1000 - 400, T + 2);
        settleAt(T + 8);
        assertEq(refunded(), held);
    }

    function test_implausibleGap_isNotChargedLate() public {
        uint256 held = buyAt(T);
        warn(sqrtOf(1.25e18), T * 1000 - 600, T + 2);
        settleAt(T + 7);
        assertEq(refunded(), held);
    }

    function test_hold_cannotBeSettledEarly() public {
        buyAt(T);
        assertEq(settleAt(T + 6), 0);
        assertEq(refunded(), 0);
        assertEq(settleAt(T + 7), 1);
    }

    function test_hold_isSettledOnce() public {
        uint256 held = buyAt(T);
        assertEq(settleAt(T + 7), 1);
        assertEq(settleAt(T + 8), 0);
        assertEq(refunded(), held);
    }

    function test_settle_respectsTheLimitAndTheOrder() public {
        buyAt(T);
        buyAt(T + 1);
        buyAt(T + 2);
        vm.warp(T + 8); // two of the three have ended
        assertEq(hook.settle(id, 1), 1);
        assertEq(hook.settle(id, 10), 1);
        vm.warp(T + 9);
        assertEq(hook.settle(id, 10), 1);
        assertEq(claims(currency0), 0);
    }

    function test_nextSwap_settlesEndedHolds() public {
        uint256 a = buyAt(T);
        uint256 b = buyAt(T + 1);
        swapAt(T + 10, false, -1e18, abi.encode(address(0x8888)));
        assertEq(refunded(), a + b);
    }

    function test_nextWarning_settlesEndedHolds() public {
        uint256 held = buyAt(T);
        warn(SQRT_PRICE_1_1, (T + 9) * 1000, T + 10);
        assertEq(refunded(), held);
    }

    // ------------------------------------------------------------------ who gets the refund
    function test_refund_goesToTheUserOfARouterThatNamesThem() public {
        RouterWithSender router = new RouterWithSender(manager, TRADER);
        MockERC20(Currency.unwrap(currency1)).approve(address(router), type(uint256).max);
        router.swap(
            key_,
            IPoolManager.SwapParams({zeroForOne: false, amountSpecified: -1e18, sqrtPriceLimitX96: MAX_PRICE_LIMIT}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ZERO_BYTES
        );
        uint256 held = claims(currency0);
        settleAt(T + 7);
        assertEq(refunded(), held);
    }

    function test_refund_goesToTheCallerOtherwise() public {
        swapAt(T, false, -1e18, ZERO_BYTES);
        uint256 held = claims(currency0);
        settleAt(T + 7);
        assertEq(currency0.balanceOf(address(swapRouter)), held);
    }

    function test_refund_aBlockedRecipientCannotStopTheOthers() public {
        uint256 a = buyAt(T);
        swapAt(T, false, -1e18, abi.encode(address(0x8888)));
        address token = Currency.unwrap(currency0);
        vm.mockCallRevert(
            token, abi.encodeWithSelector(bytes4(keccak256("transfer(address,uint256)")), TRADER), "blocked"
        );
        assertEq(settleAt(T + 7), 2);
        assertEq(manager.balanceOf(TRADER, currency0.toId()), a); // kept for them as a claim in the PoolManager
        assertGt(currency0.balanceOf(address(0x8888)), 0);
    }

    // ------------------------------------------------------------------ late fees go to LPs
    function chargeABot() internal returns (uint256 held) {
        held = buyAt(T);
        warn(sqrtOf(1.02e18), T * 1000 - 600, T + 2);
        settleAt(T + 7);
    }

    function test_lateFees_arePaidToLPsByTheNextWarning() public {
        uint256 held = chargeABot();
        (uint256 growthBefore,) = manager.getFeeGrowthGlobals(id);
        warn(sqrtOf(1.02e18), (T + 9) * 1000, T + 10);
        (uint256 growthAfter,) = manager.getFeeGrowthGlobals(id);
        uint256 paid = (growthAfter - growthBefore) * 1000e18 >> 128;
        assertApproxEqAbs(paid, held, 1);
        (uint128 fees0, uint128 fees1) = hook.lateFees(id);
        assertEq(fees0, 0);
        assertEq(fees1, 0);
        assertEq(claims(currency0), 0);
    }

    /// Anyone can settle. If that paid LPs, a bot could add liquidity, settle and leave in one transaction,
    /// and get its late fee back.
    function test_settle_doesNotPayLPs() public {
        (uint256 growthBefore,) = manager.getFeeGrowthGlobals(id);
        buyAt(T);
        (uint256 growthSwap,) = manager.getFeeGrowthGlobals(id);
        assertEq(growthSwap, growthBefore); // the swap fee was paid in token1
        warn(sqrtOf(1.02e18), T * 1000 - 600, T + 2);
        assertEq(settleAt(T + 7), 1);
        (uint256 growthAfter,) = manager.getFeeGrowthGlobals(id);
        assertEq(growthAfter, growthBefore);
    }

    function test_noLiquidity_theWarningStillLandsAndFeesWait() public {
        uint256 held = chargeABot();
        addLiquidity(-1000e18);
        warn(sqrtOf(1.01e18), (T + 9) * 1000, T + 10);
        (uint160 ref,,) = hook.refs(id);
        assertEq(ref, sqrtOf(1.01e18));
        (uint128 fees0,) = hook.lateFees(id);
        assertEq(fees0, held);
    }

    function test_noLiquidity_endedHoldsAreStillRefunded() public {
        chargeABot(); // a late fee is waiting for LPs
        uint256 held = buyAt(T + 8);
        addLiquidity(-1000e18);
        warn(sqrtOf(1.0e18), (T + 15) * 1000, T + 16);
        assertEq(refunded(), held);
    }

    function test_failedSettlement_doesNotUndoTheWarning() public {
        vm.mockCallRevert(address(manager), abi.encodeWithSelector(IPoolManager.unlock.selector), "busy");
        warn(sqrtOf(1.02e18), T * 1000, T + 1);
        (uint160 ref,,) = hook.refs(id);
        assertEq(ref, sqrtOf(1.02e18));
    }

    function testFuzz_heldTokens_alwaysCoverWhatIsOwed(uint256 seed) public {
        uint256 t = T;
        for (uint256 i; i < 12; i++) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            t += r % 5;
            int256 amount = int256(1e12 + (r >> 8) % 5e18);
            if (r >> 80 & 3 == 0) warn(sqrtOf(0.97e18 + (r >> 16) % 0.06e18), t * 1000 - (r >> 90) % 3000, t);
            else swapAt(t, r >> 81 & 1 == 0, r >> 82 & 1 == 0 ? amount : -amount, abi.encode(TRADER));
        }
        settleAt(t + 7);
        // Nothing is open any more, so the hook holds exactly the late fees it owes to LPs.
        (uint128 fees0, uint128 fees1) = hook.lateFees(id);
        assertEq(claims(currency0), fees0);
        assertEq(claims(currency1), fees1);
    }

    // ------------------------------------------------------------------ the fee at the time of the swap
    function test_fee_usesTheReferenceLikeTheFirstHook() public {
        (uint24 fee, bool toxic,) = hook.quoteFee(id, false);
        assertEq(fee, 3000);
        warn(sqrtOf(1.02e18), T * 1000, T + 1);
        (fee, toxic,) = hook.quoteFee(id, false);
        assertTrue(toxic);
        assertApproxEqAbs(fee, 13_200, 100);
        (fee, toxic,) = hook.quoteFee(id, true); // the other direction
        assertEq(fee, 3000);
        assertFalse(toxic);
        vm.warp(T + 61);
        (fee,,) = hook.quoteFee(id, false);
        assertGt(fee, 3000);
        vm.warp(T + 62); // expired
        (fee,,) = hook.quoteFee(id, false);
        assertEq(fee, 3000);
    }

    function test_fee_ignoresNoiseAndImplausibleGaps() public {
        deploy(withMinGap(50));
        warn(sqrtOf(1.004e18), T * 1000, T + 1);
        (uint24 fee,, uint256 gap) = hook.quoteFee(id, false);
        assertGt(gap, 30);
        assertEq(fee, 3000);
        warn(sqrtOf(1.25e18), T * 1000 + 200, T + 1);
        (fee,,) = hook.quoteFee(id, false);
        assertEq(fee, 3000);
    }

    function withMinGap(uint16 gap) internal pure returns (FeeReflexHoldHook.Config memory c) {
        c = defaultConfig();
        c.minGapBps = gap;
    }

    function test_olderPrice_isIgnored() public {
        warn(sqrtOf(1.02e18), T * 1000, T + 1);
        warn(sqrtOf(1.05e18), T * 1000 - 200, T + 2);
        (uint160 ref,,) = hook.refs(id);
        assertEq(ref, sqrtOf(1.02e18));
    }

    // ------------------------------------------------------------------ setup and access
    function test_pool_mustUseDynamicFeesAndErc20s() public {
        vm.expectRevert();
        manager.initialize(PoolKey(currency0, currency1, 3000, 60, IHooks(FLAGS)), SQRT_PRICE_1_1);
        PoolKey memory native =
            PoolKey(Currency.wrap(address(0)), currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, 60, IHooks(FLAGS));
        vm.expectRevert(
            abi.encodeWithSelector(
                CustomRevert.WrappedError.selector,
                FLAGS,
                IHooks.beforeInitialize.selector,
                abi.encodeWithSelector(FeeReflexHoldHook.NativeCurrencyNotSupported.selector),
                abi.encodeWithSelector(Hooks.HookCallFailed.selector)
            )
        );
        manager.initialize(native, SQRT_PRICE_1_1);
    }

    function expectBadConfig(FeeReflexHoldHook.Config memory c) internal {
        vm.expectRevert(FeeReflexHoldHook.BadConfig.selector);
        new FeeReflexHoldHook(manager, PROXY, address(this), c, leadClock());
    }

    function test_rejectsBadConfig() public {
        FeeReflexHoldHook.Config memory c = defaultConfig();
        c.baseFee = 50_001;
        expectBadConfig(c);
        c = defaultConfig();
        c.maxFee = 100_001;
        expectBadConfig(c);
        c = defaultConfig();
        c.captureBps = 10_001;
        expectBadConfig(c);
        c = defaultConfig();
        c.refTtl = 0;
        expectBadConfig(c);
        c = defaultConfig();
        c.maxTrustedGapBps = c.minGapBps;
        expectBadConfig(c);
        c = defaultConfig();
        c.holdPips = 0;
        expectBadConfig(c);
        c.holdPips = 10_001; // more than 1%
        expectBadConfig(c);
        c = defaultConfig();
        c.holdSeconds = 0;
        expectBadConfig(c);
        c.holdSeconds = 61;
        expectBadConfig(c);
    }

    function test_onlyTheProxyAndOurReactiveContractCanWarn() public {
        vm.expectRevert(FeeReflexHoldHook.NotCallbackProxy.selector);
        hook.setReference(REACTIVE, id, SQRT_PRICE_1_1, 1, 1);
        vm.prank(PROXY);
        vm.expectRevert(FeeReflexHoldHook.NotReactive.selector);
        hook.setReference(address(0xDEAD), id, SQRT_PRICE_1_1, 1, 1);
        deploy(defaultConfig());
        vm.store(FLAGS, bytes32(0), bytes32(0)); // no reactive contract set yet
        vm.prank(PROXY);
        vm.expectRevert(FeeReflexHoldHook.NotReactive.selector);
        hook.setReference(address(0), id, SQRT_PRICE_1_1, 1, 1);
    }

    function test_onlyThePoolManagerCanCallTheHook() public {
        IPoolManager.SwapParams memory p = IPoolManager.SwapParams(false, -1e18, MAX_PRICE_LIMIT);
        vm.expectRevert(FeeReflexHoldHook.NotPoolManager.selector);
        hook.beforeSwap(address(this), key_, p, ZERO_BYTES);
        vm.expectRevert(FeeReflexHoldHook.NotPoolManager.selector);
        hook.afterSwap(address(this), key_, p, BalanceDelta.wrap(0), ZERO_BYTES);
        vm.expectRevert(FeeReflexHoldHook.NotPoolManager.selector);
        hook.beforeInitialize(address(this), key_, SQRT_PRICE_1_1);
        vm.expectRevert(FeeReflexHoldHook.NotPoolManager.selector);
        hook.unlockCallback(abi.encode(id, 1, true));
    }

    function test_reactiveContract_isSetOnceByTheOwner() public {
        vm.expectRevert(FeeReflexHoldHook.ReactiveAlreadySet.selector);
        hook.setReactive(address(1));
        vm.prank(address(0xDEAD));
        vm.expectRevert(FeeReflexHoldHook.NotOwner.selector);
        hook.setReactive(address(1));
    }

    function test_reactiveContract_cannotBeZero() public {
        deploy(defaultConfig());
        vm.store(FLAGS, bytes32(0), bytes32(0)); // not set yet
        vm.expectRevert(FeeReflexHoldHook.ZeroAddress.selector);
        hook.setReactive(address(0));
    }

    function test_payments_onlyTheProxyCollectsAndOnlyTheOwnerWithdraws() public {
        vm.deal(FLAGS, 1 ether);
        vm.expectRevert(FeeReflexHoldHook.NotCallbackProxy.selector);
        hook.pay(1);
        vm.prank(PROXY);
        hook.pay(0.1 ether);
        assertEq(PROXY.balance, 0.1 ether);
        vm.mockCall(PROXY, abi.encodeWithSignature("debt(address)", FLAGS), abi.encode(0.2 ether));
        hook.coverDebt();
        assertEq(PROXY.balance, 0.3 ether);
        vm.prank(address(0xDEAD));
        vm.expectRevert(FeeReflexHoldHook.NotOwner.selector);
        hook.withdraw(1);
        hook.withdraw(0.7 ether);
        assertEq(FLAGS.balance, 0);
    }

    // ------------------------------------------------------------------ gas
    /// The reactive contract gives each callback 500,000 gas. The worst case must fit: save the price, settle the
    /// most holds a callback settles, and pay LPs.
    function test_gas_worstCallbackFitsTheLimit() public {
        chargeABot();
        swapAt(T + 8, true, -3e18, abi.encode(TRADER));
        warn(sqrtOf(0.98e18), (T + 8) * 1000, T + 9);
        settleAt(T + 15);
        for (uint160 i; i < 4; i++) {
            swapAt(T + 16, i % 2 == 0, -1e18, abi.encode(address(0x9000 + i)));
        }
        vm.warp(T + 30);
        vm.prank(PROXY);
        uint256 g = gasleft();
        hook.setReference{gas: 500_000}(REACTIVE, id, SQRT_PRICE_1_1, (T + 29) * 5, T + 29);
        g -= gasleft();
        emit log_named_uint("worst callback gas", g);
        assertLt(g, 400_000);
        assertGt(currency1.balanceOf(address(0x9000)), 0); // it did settle
    }

    function test_gas_swap() public {
        swapAt(T, false, -1e18, abi.encode(TRADER));
        vm.warp(T + 1);
        uint256 g = gasleft();
        swapRouter.swap(
            key_,
            IPoolManager.SwapParams({zeroForOne: false, amountSpecified: -1e18, sqrtPriceLimitX96: MAX_PRICE_LIMIT}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            abi.encode(TRADER)
        );
        emit log_named_uint("swap gas with a hold, warm", g - gasleft());
    }
}
