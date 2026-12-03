// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, Vm, console2} from "forge-std/Test.sol";
import {Deployers} from "v4-core/test/utils/Deployers.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {FixedPointMathLib} from "solmate/src/utils/FixedPointMathLib.sol";
import {FeeReflexHook} from "../src/FeeReflexHook.sol";
import {HookMiner} from "../script/lib/HookMiner.sol";

/// Tests run against a REAL Uniswap v4 PoolManager deployed locally by v4-core's Deployers.
contract FeeReflexHookTest is Test, Deployers {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    address constant PROXY = address(0xC0FFEE); // stands in for Reactive's callback proxy
    address constant REACTIVE = address(0xBEEF); // stands in for our reactive contract on Lasna

    FeeReflexHook hook;
    PoolKey guardedKey; // dynamic-fee pool with our hook
    PoolKey controlKey; // ordinary 0.30% pool, no hook: what LPs get today
    PoolId guardedId;
    PoolId controlId;

    IPoolManager.ModifyLiquidityParams WIDE = IPoolManager.ModifyLiquidityParams({
        tickLower: -6000, // about -45% .. +82% around price 1.0
        tickUpper: 6000,
        liquidityDelta: 1000e18,
        salt: 0
    });

    function defaultConfig() internal pure returns (FeeReflexHook.Config memory) {
        return FeeReflexHook.Config({
            baseFee: 3000, maxFee: 50_000, captureBps: 6000, minGapBps: 10, maxTrustedGapBps: 1000, refTtl: 60
        });
    }

    function setUp() public {
        deployFreshManagerAndRouters();
        deployMintAndApprove2Currencies();

        // v4 reads a hook's permissions from its ADDRESS. Put the contract at an address whose
        // low 14 bits are exactly BEFORE_INITIALIZE | BEFORE_SWAP. (On a real chain we mine a
        // CREATE2 salt for this; in tests Foundry can place code anywhere.)
        address flags = address(uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG) ^ (0x4444 << 144));
        deployCodeTo(
            "FeeReflexHook.sol:FeeReflexHook", abi.encode(manager, PROXY, address(this), defaultConfig()), flags
        );
        hook = FeeReflexHook(payable(flags));
        hook.setReactive(REACTIVE);

        (guardedKey, guardedId) =
            initPool(currency0, currency1, IHooks(address(hook)), LPFeeLibrary.DYNAMIC_FEE_FLAG, SQRT_PRICE_1_1);
        (controlKey, controlId) = initPool(currency0, currency1, IHooks(address(0)), 3000, SQRT_PRICE_1_1);
        modifyLiquidityRouter.modifyLiquidity(guardedKey, WIDE, ZERO_BYTES);
        modifyLiquidityRouter.modifyLiquidity(controlKey, WIDE, ZERO_BYTES);
    }

    // ------------------------------------------------------------------ helpers
    function sqrtOf(uint256 priceE18) internal pure returns (uint160) {
        return uint160((uint256(SQRT_PRICE_1_1) * FixedPointMathLib.sqrt(priceE18 * 1e18)) / 1e18);
    }

    function pushRef(uint160 ref, uint256 originBlock) internal {
        vm.prank(PROXY);
        hook.setReference(REACTIVE, guardedId, ref, originBlock, block.timestamp);
    }

    function price(PoolId id) internal view returns (uint160 p) {
        (p,,,) = manager.getSlot0(id);
    }

    /// One arbitrage round: trade until (pool price incl. fee) meets the reference, exactly what a
    /// rational arbitrageur does. Returns the arb's profit valued at the reference price (token1).
    function arbRound(PoolKey memory k, PoolId id, uint160 ref, uint24 feePips) internal returns (int256 profit) {
        uint160 cur = price(id);
        bool zeroForOne = ref < cur;
        // Stop where moving further costs more in fee than it earns: sqrtLimit = sqrtRef / sqrt(1 + fee) (buying)
        uint256 s = FixedPointMathLib.sqrt((1e6 + uint256(feePips)) * 1e12); // sqrt(1+fee) * 1e9
        uint160 limit = zeroForOne ? uint160(uint256(ref) * s / 1e9) : uint160(uint256(ref) * 1e9 / s);
        if (zeroForOne ? limit >= cur : limit <= cur) return 0; // not worth trading
        BalanceDelta d = swapRouter.swap(
            k,
            IPoolManager.SwapParams({zeroForOne: zeroForOne, amountSpecified: -1e30, sqrtPriceLimitX96: limit}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ZERO_BYTES
        );
        // value both legs at the reference (true) price
        int256 a0 = d.amount0();
        int256 a1 = d.amount1();
        uint256 px = FullMath.mulDiv(FullMath.mulDiv(1e18, ref, 1 << 96), ref, 1 << 96); // token1 per token0, 1e18
        int256 a0InToken1 =
            a0 >= 0 ? int256(FullMath.mulDiv(uint256(a0), px, 1e18)) : -int256(FullMath.mulDiv(uint256(-a0), px, 1e18));
        return a0InToken1 + a1;
    }

    // ------------------------------------------------------------------ fee behaviour
    function test_noReference_chargesBaseFee() public view {
        (uint24 fee, bool toxic,) = hook.quoteFee(guardedId, true);
        assertEq(fee, 3000);
        assertFalse(toxic);
    }

    function test_swapTowardReference_isToxic() public {
        pushRef(sqrtOf(1.02e18), 1); // true price is 2% ABOVE our pool
        (uint24 fee, bool toxic, uint256 gap) = hook.quoteFee(guardedId, false); // buying token0 pushes price up
        assertTrue(toxic);
        assertApproxEqAbs(gap, 200, 1);
        assertApproxEqAbs(fee, 13_200, 100); // 0.30% + 60% of (2.00% - 0.30%)
    }

    function test_swapAwayFromReference_paysBaseFee() public {
        pushRef(sqrtOf(1.02e18), 1);
        (uint24 fee, bool toxic,) = hook.quoteFee(guardedId, true); // selling token0 moves price down, away
        assertEq(fee, 3000);
        assertFalse(toxic);
    }

    function test_implausibleGap_isDistrusted() public {
        // A reference 25% away from our pool within seconds: treat as a manipulated lead pool.
        pushRef(sqrtOf(1.25e18), 1);
        (uint24 fee, bool toxic, uint256 gap) = hook.quoteFee(guardedId, false);
        assertGt(gap, 1000);
        assertEq(fee, 3000);
        assertFalse(toxic);
    }

    function test_rejectsBadConfig() public {
        FeeReflexHook.Config memory c = defaultConfig();
        c.maxTrustedGapBps = c.minGapBps; // must be strictly above the noise floor
        vm.expectRevert(FeeReflexHook.BadConfig.selector);
        hook.setConfig(c);
        c = defaultConfig();
        c.baseFee = 60_000; // above maxFee
        vm.expectRevert(FeeReflexHook.BadConfig.selector);
        hook.setConfig(c);
    }

    function test_rejectsMaxFeeAboveTenPercent() public {
        FeeReflexHook.Config memory c = defaultConfig();
        c.maxFee = 100_000; // exactly 10% is allowed
        hook.setConfig(c);
        c.maxFee = 100_001;
        vm.expectRevert(FeeReflexHook.BadConfig.selector);
        hook.setConfig(c);
    }

    function test_rejectsCaptureAboveHundredPercent() public {
        FeeReflexHook.Config memory c = defaultConfig();
        c.captureBps = 10_000; // exactly 100% is allowed
        hook.setConfig(c);
        c.captureBps = 10_001;
        vm.expectRevert(FeeReflexHook.BadConfig.selector);
        hook.setConfig(c);
    }

    function test_rejectsZeroLifetime() public {
        FeeReflexHook.Config memory c = defaultConfig();
        c.refTtl = 0;
        vm.expectRevert(FeeReflexHook.BadConfig.selector);
        hook.setConfig(c);
    }

    function test_onlyOwnerCanConfigure() public {
        vm.prank(address(0xDEAD));
        vm.expectRevert(FeeReflexHook.NotOwner.selector);
        hook.setConfig(defaultConfig());
    }

    /// Gas the hook adds to every swap on the guarded pool (paid by swappers on Unichain).
    function test_gas_beforeSwap() public {
        pushRef(sqrtOf(1.02e18), 1);
        vm.prank(address(manager));
        uint256 g0 = gasleft();
        hook.beforeSwap(
            address(this),
            guardedKey,
            IPoolManager.SwapParams({zeroForOne: false, amountSpecified: -1e18, sqrtPriceLimitX96: MAX_PRICE_LIMIT}),
            ZERO_BYTES
        );
        emit log_named_uint("beforeSwap() gas, toxic path, cold", g0 - gasleft());
        vm.prank(PROXY);
        g0 = gasleft();
        hook.setReference(REACTIVE, guardedId, sqrtOf(1.03e18), 2, block.timestamp);
        emit log_named_uint("setReference() gas (callback execution)", g0 - gasleft());
    }

    /// The deploy script's salt mining, end to end: mined address == CREATE2 result, and the hook's
    /// own constructor check (validateHookPermissions) accepts it. Then a pool can use it.
    function test_hookMiner_findsDeployableAddress() public {
        uint160 flags = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG;
        bytes memory args = abi.encode(manager, PROXY, address(this), defaultConfig());
        (address predicted, bytes32 salt) = HookMiner.find(address(this), flags, type(FeeReflexHook).creationCode, args);
        FeeReflexHook mined = new FeeReflexHook{salt: salt}(manager, PROXY, address(this), defaultConfig());
        assertEq(address(mined), predicted);
        assertEq(uint160(address(mined)) & HookMiner.FLAG_MASK, flags);
        initPool(currency0, currency1, IHooks(address(mined)), LPFeeLibrary.DYNAMIC_FEE_FLAG, SQRT_PRICE_1_1);
    }

    function test_hookAtWrongAddress_reverts() public {
        // Deployed with plain CREATE: the address bits are random, so the constructor must refuse.
        vm.expectRevert();
        new FeeReflexHook(manager, PROXY, address(this), defaultConfig());
    }

    // ------------------------------------------------------------------ paying for callbacks
    function test_callbackProxyCanCollectPayment() public {
        vm.deal(address(hook), 1 ether);
        vm.prank(PROXY);
        hook.pay(0.1 ether);
        assertEq(PROXY.balance, 0.1 ether);
        assertEq(address(hook).balance, 0.9 ether);
    }

    function test_onlyCallbackProxyCanCollectPayment() public {
        vm.deal(address(hook), 1 ether);
        vm.prank(address(0xBAD));
        vm.expectRevert(FeeReflexHook.NotCallbackProxy.selector);
        hook.pay(0.1 ether);
    }

    function test_coverDebtPaysExactlyTheProxyDebt() public {
        vm.deal(address(hook), 1 ether);
        vm.mockCall(PROXY, abi.encodeWithSignature("debt(address)", address(hook)), abi.encode(0.003 ether));
        vm.prank(address(0x1234)); // anyone may trigger it: funds can only go to the proxy
        hook.coverDebt();
        assertEq(PROXY.balance, 0.003 ether);
    }

    function test_onlyOwnerCanWithdraw() public {
        vm.deal(address(hook), 1 ether);
        vm.prank(address(0xBAD));
        vm.expectRevert(FeeReflexHook.NotOwner.selector);
        hook.withdraw(1 ether);
        uint256 before = address(this).balance;
        hook.withdraw(0.4 ether);
        assertEq(address(this).balance - before, 0.4 ether);
    }

    function test_unusedHookEntryPointsRevert() public {
        IPoolManager.ModifyLiquidityParams memory mp;
        IPoolManager.SwapParams memory sp;
        BalanceDelta zero;
        vm.expectRevert(FeeReflexHook.HookNotImplemented.selector);
        hook.afterInitialize(address(0), guardedKey, 0, 0);
        vm.expectRevert(FeeReflexHook.HookNotImplemented.selector);
        hook.beforeAddLiquidity(address(0), guardedKey, mp, "");
        vm.expectRevert(FeeReflexHook.HookNotImplemented.selector);
        hook.afterAddLiquidity(address(0), guardedKey, mp, zero, zero, "");
        vm.expectRevert(FeeReflexHook.HookNotImplemented.selector);
        hook.beforeRemoveLiquidity(address(0), guardedKey, mp, "");
        vm.expectRevert(FeeReflexHook.HookNotImplemented.selector);
        hook.afterRemoveLiquidity(address(0), guardedKey, mp, zero, zero, "");
        vm.expectRevert(FeeReflexHook.HookNotImplemented.selector);
        hook.afterSwap(address(0), guardedKey, sp, zero, "");
        vm.expectRevert(FeeReflexHook.HookNotImplemented.selector);
        hook.beforeDonate(address(0), guardedKey, 0, 0, "");
        vm.expectRevert(FeeReflexHook.HookNotImplemented.selector);
        hook.afterDonate(address(0), guardedKey, 0, 0, "");
    }

    function test_hookEntryPointsOnlyCallableByPoolManager() public {
        IPoolManager.SwapParams memory sp =
            IPoolManager.SwapParams({zeroForOne: true, amountSpecified: -1, sqrtPriceLimitX96: MIN_PRICE_LIMIT});
        vm.expectRevert(FeeReflexHook.NotPoolManager.selector);
        hook.beforeSwap(address(this), guardedKey, sp, "");
        vm.expectRevert(FeeReflexHook.NotPoolManager.selector);
        hook.beforeInitialize(address(this), guardedKey, SQRT_PRICE_1_1);
    }

    function test_tinyGap_isIgnored() public {
        pushRef(sqrtOf(1.0005e18), 1); // 5 bps < minGapBps (10)
        (uint24 fee, bool toxic,) = hook.quoteFee(guardedId, false);
        assertEq(fee, 3000);
        assertFalse(toxic);
    }

    function test_referenceExpires() public {
        pushRef(sqrtOf(1.02e18), 1);
        vm.warp(block.timestamp + 61);
        (uint24 fee, bool toxic,) = hook.quoteFee(guardedId, false);
        assertEq(fee, 3000);
        assertFalse(toxic);
    }

    function test_feeIsAppliedInRealSwap() public {
        pushRef(sqrtOf(1.02e18), 1);
        vm.recordLogs();
        swap(guardedKey, false, -1e18, ZERO_BYTES); // Deployers helper: exact-in 1 token1
        // Check the PoolManager's own Swap event reports our overridden fee.
        bytes32 swapTopic = keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].topics[0] == swapTopic) {
                (,,,,, uint24 fee) = abi.decode(logs[i].data, (int128, int128, uint160, uint128, int24, uint24));
                assertApproxEqAbs(fee, 13_200, 100);
                found = true;
            }
        }
        assertTrue(found);
    }

    // ------------------------------------------------------------------ callback safety
    function test_onlyCallbackProxy() public {
        vm.expectRevert(FeeReflexHook.NotCallbackProxy.selector);
        hook.setReference(REACTIVE, guardedId, sqrtOf(1.02e18), 1, 0);
    }

    function test_onlyOurReactiveContract() public {
        vm.prank(PROXY);
        vm.expectRevert(FeeReflexHook.NotReactive.selector);
        hook.setReference(address(0xBAD), guardedId, sqrtOf(1.02e18), 1, 0);
    }

    function test_outOfOrderCallbackIgnored() public {
        pushRef(sqrtOf(1.02e18), 100);
        pushRef(sqrtOf(1.1e18), 99); // older observation arrives late
        (uint160 ref,,) = hook.refs(guardedId);
        assertEq(ref, sqrtOf(1.02e18));
    }

    function test_rejectsStaticFeePool() public {
        // A static-fee pool would silently ignore our fee override, so the hook refuses it.
        vm.expectRevert();
        initPool(currency0, currency1, IHooks(address(hook)), 3000, SQRT_PRICE_1_1);
    }

    function test_setReactiveOnlyOnce() public {
        vm.expectRevert(FeeReflexHook.ReactiveAlreadySet.selector);
        hook.setReactive(address(1));
    }

    /// A hook whose reactive contract hasn't been set yet, as it is right after deployment.
    function unwiredHook() internal returns (FeeReflexHook) {
        address at = address(uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG) ^ (0x5555 << 144));
        deployCodeTo("FeeReflexHook.sol:FeeReflexHook", abi.encode(manager, PROXY, address(this), defaultConfig()), at);
        return FeeReflexHook(payable(at));
    }

    /// Whoever sets the reactive contract controls every reference, so a stranger must not get there first.
    function test_onlyOwnerCanSetReactive() public {
        FeeReflexHook h = unwiredHook();
        vm.prank(address(0xDEAD));
        vm.expectRevert(FeeReflexHook.NotOwner.selector);
        h.setReactive(address(0xDEAD));
        h.setReactive(REACTIVE);
        assertEq(h.reactive(), REACTIVE);
    }

    function test_reactiveCannotBeZero() public {
        FeeReflexHook h = unwiredHook();
        vm.expectRevert(FeeReflexHook.ZeroAddress.selector);
        h.setReactive(address(0));
    }

    // ------------------------------------------------------------------ the point of it all
    /// Same 2% price shock hits both pools. A rational arbitrageur trades each pool back toward the
    /// true price, round after round, until it's no longer profitable. We compare what the arb
    /// extracts from LPs in each pool.
    function test_LPsKeepMoreOfTheGap() public {
        uint160 ref = sqrtOf(1.02e18);
        pushRef(ref, 1);

        // Control pool: one round is enough, fee is always 0.30%.
        int256 controlProfit = arbRound(controlKey, controlId, ref, 3000);

        // Guarded pool: fee is re-priced every round from the shrinking gap.
        int256 guardedProfit;
        for (uint256 i; i < 20; i++) {
            (uint24 fee, bool toxic,) = hook.quoteFee(guardedId, ref < price(guardedId));
            if (!toxic) fee = 3000;
            int256 p = arbRound(guardedKey, guardedId, ref, fee);
            if (p == 0) break;
            guardedProfit += p;
        }
        // Honest accounting: let the reference expire and give the arb one more go at the plain
        // base fee, so we count everything it can ever extract from this shock.
        vm.warp(block.timestamp + 61);
        guardedProfit += arbRound(guardedKey, guardedId, ref, 3000);

        // Both pools must end up equally close to the true price: the guard costs LPs nothing in
        // price accuracy, it only changes who keeps the value.
        assertApproxEqRel(price(guardedId), price(controlId), 0.001e18, "guarded pool must converge like a normal pool");

        console2.log("arb profit, control pool (token1 wei):", controlProfit);
        console2.log("arb profit, guarded pool (token1 wei):", guardedProfit);
        console2.log("share of today's LP loss that LPs keep (%):", uint256(100 - guardedProfit * 100 / controlProfit));

        assertGt(controlProfit, 0);
        assertLt(guardedProfit, controlProfit / 2, "guard should cut arb extraction by more than half");
    }
}
