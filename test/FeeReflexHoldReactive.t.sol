// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test} from "forge-std/Test.sol";
import {IReactive} from "reactive-lib/interfaces/IReactive.sol";
import {ISystemContract} from "reactive-lib/interfaces/ISystemContract.sol";
import {AbstractPayer} from "reactive-lib/base/AbstractPayer.sol";
import {FeeReflexHoldReactive} from "../src/FeeReflexHoldReactive.sol";
import {MockSystem} from "./FeeReflexReactive.t.sol";
import {FeeMath} from "../src/libraries/FeeMath.sol";

contract FeeReflexHoldReactiveTest is Test {
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    uint256 constant BASE = 84532;
    uint256 constant UNICHAIN = 1301;
    address constant BASE_PM = address(0xB0);
    address constant UNI_PM = address(0xB1);
    address constant HOOK = address(0xB2);
    bytes32 constant LEAD_ID = keccak256("lead");
    bytes32 constant GUARD_ID = keccak256("guarded");
    uint160 constant SQRT_1 = 79228162514264337593543950336;

    MockSystem sys;
    FeeReflexHoldReactive rc;

    function setUp() public {
        vm.etch(SYSTEM, address(new MockSystem()).code);
        sys = MockSystem(payable(SYSTEM));
        rc = deploy(false);
    }

    function deploy(bool inverted) internal returns (FeeReflexHoldReactive) {
        return new FeeReflexHoldReactive(
            FeeReflexHoldReactive.Pools(BASE, BASE_PM, LEAD_ID, UNICHAIN, UNI_PM, GUARD_ID, HOOK, inverted),
            FeeReflexHoldReactive.Tuning({
                triggerGapBps: 30, resendDeltaBps: 10, refreshSeconds: 20, refTtlSeconds: 60, holdSeconds: 6
            })
        );
    }

    // ------------------------------------------------------------------ helpers
    function sqrtFromBps(int256 bpsAbove1) internal pure returns (uint160) {
        // sqrt(1 + bps/1e4) * 2^96, good enough for small moves via sqrt on 1e36 scale
        uint256 p = uint256(int256(1e18) + bpsAbove1 * 1e14);
        return uint160(uint256(SQRT_1) * _sqrt(p * 1e18) / 1e18);
    }

    function _sqrt(uint256 x) internal pure returns (uint256 z) {
        z = x;
        uint256 y = x / 2 + 1;
        while (y < z) {
            z = y;
            y = (x / y + y) / 2;
        }
    }

    function swapLog(uint256 chainId, address pm, bytes32 id, uint160 sqrtP, uint256 blockNo)
        internal
        pure
        returns (IReactive.LogRecord memory l)
    {
        l.chainId = chainId;
        l.contractAddress = pm;
        l.topic0 = uint256(keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)"));
        l.topic1 = uint256(id);
        l.data = abi.encode(int128(-1), int128(1), sqrtP, uint128(1e18), int24(0), uint24(3000));
        l.blockNumber = blockNo;
    }

    function feed(IReactive.LogRecord memory l) internal {
        vm.prank(SYSTEM);
        rc.react(l);
    }

    function guarded(uint160 p) internal {
        feed(swapLog(UNICHAIN, UNI_PM, GUARD_ID, p, 1));
    }

    function lead(uint160 p, uint256 blockNo) internal {
        feed(swapLog(BASE, BASE_PM, LEAD_ID, p, blockNo));
    }

    // ------------------------------------------------------------------ tests
    function test_subscribesToBothPoolsAndTheHook() public view {
        assertEq(sys.subCount(), 3);
        (uint256 c0, address a0,, uint256 t0) = sys.subs(0);
        assertEq(c0, BASE);
        assertEq(a0, BASE_PM);
        assertEq(bytes32(t0), LEAD_ID, "must filter on the lead pool id, not every v4 pool");
        (uint256 c2, address a2,,) = sys.subs(2);
        assertEq(c2, UNICHAIN);
        assertEq(a2, HOOK);
    }

    function test_onlySystemCanCallReact() public {
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        rc.react(swapLog(BASE, BASE_PM, LEAD_ID, SQRT_1, 1));
    }

    /// Regression (found in the fork rehearsal): right after deployment nobody has swapped on our
    /// own pool, so its price is unknown. The first lead move must still reach the hook.
    function test_firstLeadMovePushesBeforeGuardedPriceKnown() public {
        lead(sqrtFromBps(200), 10);
        assertEq(sys.callbackCount(), 1);
        // ...and a burst right after is still de-duplicated
        lead(sqrtFromBps(201), 11);
        assertEq(sys.callbackCount(), 1);
    }

    function test_guardedSwapReArmsExpiredReference() public {
        guarded(SQRT_1);
        lead(sqrtFromBps(200), 1); // push #1
        vm.warp(block.timestamp + 61); // hook's reference has expired
        guarded(SQRT_1); // our pool trades, still 2% away from the true price
        assertEq(sys.callbackCount(), 2, "expired reference must be re-armed from the last lead price");
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.callbackAt(1);
        (,, uint160 ref, uint256 originBlock,) =
            abi.decode(_args(c.payload), (address, bytes32, uint160, uint256, uint256));
        assertEq(ref, sqrtFromBps(200));
        assertEq(originBlock, 1, "re-armed reference keeps the lead block it came from");
    }

    function test_guardedSwapWithFreshReferenceIsNoOp() public {
        guarded(SQRT_1);
        lead(sqrtFromBps(200), 1);
        guarded(sqrtFromBps(100)); // arb half-closes the gap; hook already has a fresh reference
        assertEq(sys.callbackCount(), 1);
    }

    function _args(bytes memory payload) internal pure returns (bytes memory out) {
        out = new bytes(payload.length - 4);
        for (uint256 i; i < out.length; i++) {
            out[i] = payload[i + 4];
        }
    }

    function test_smallGapDoesNothing() public {
        guarded(SQRT_1);
        lead(sqrtFromBps(20), 10); // 20 bps < 30 bps trigger
        assertEq(sys.callbackCount(), 0);
    }

    function test_bigGapPushesReferenceToHook() public {
        guarded(SQRT_1);
        uint160 p = sqrtFromBps(200);
        lead(p, 777);
        assertEq(sys.callbackCount(), 1);
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.callbackAt(0);
        assertEq(c.chainId, UNICHAIN);
        assertEq(c.recipient, HOOK);
        bytes memory expected = abi.encodeWithSignature(
            "setReference(address,bytes32,uint160,uint256,uint256)",
            address(0),
            GUARD_ID,
            p,
            uint256(777),
            block.timestamp
        );
        assertEq(c.payload, expected);
    }

    function test_burstOfSwapsSendsOneCallback() public {
        // Base makes 5 blocks a second. Many swaps at nearly the same price must not spam callbacks.
        guarded(SQRT_1);
        for (uint256 i; i < 10; i++) {
            lead(sqrtFromBps(200 + int256(i % 3)), 100 + i);
        }
        assertEq(sys.callbackCount(), 1);
    }

    function test_furtherMoveUpdatesReference() public {
        guarded(SQRT_1);
        lead(sqrtFromBps(200), 1);
        lead(sqrtFromBps(260), 2); // drifted 60 bps > 10 bps resend threshold
        assertEq(sys.callbackCount(), 2);
    }

    function test_priceMovingBackUpdatesReference() public {
        // The hook must not keep charging for a gap that no longer exists.
        guarded(SQRT_1);
        lead(sqrtFromBps(200), 1);
        lead(SQRT_1, 2); // lead returns to our price: gap closed, but the hook still holds the old ref
        assertEq(sys.callbackCount(), 2);
    }

    function test_openGapIsRefreshedBeforeExpiry() public {
        guarded(SQRT_1);
        lead(sqrtFromBps(200), 1);
        vm.warp(block.timestamp + 21); // past refreshSeconds, before refTtl
        lead(sqrtFromBps(201), 2);
        assertEq(sys.callbackCount(), 2);
    }

    function test_ignoresOtherPoolsAndChains() public {
        guarded(SQRT_1);
        feed(swapLog(BASE, BASE_PM, keccak256("someone else's pool"), sqrtFromBps(500), 1));
        feed(swapLog(UNICHAIN, BASE_PM, LEAD_ID, sqrtFromBps(500), 1)); // right id, wrong chain
        assertEq(sys.callbackCount(), 0);
    }

    function test_leadPriceNeedsTheRightChainManagerAndPool() public {
        feed(swapLog(UNICHAIN, BASE_PM, LEAD_ID, sqrtFromBps(500), 1)); // wrong chain
        feed(swapLog(BASE, address(0xBAD), LEAD_ID, sqrtFromBps(500), 1)); // wrong PoolManager
        feed(swapLog(BASE, BASE_PM, GUARD_ID, sqrtFromBps(500), 1)); // wrong pool
        assertEq(rc.leadSqrtPriceX96(), 0);
    }

    function test_guardedPriceNeedsTheRightChainManagerAndPool() public {
        feed(swapLog(BASE, UNI_PM, GUARD_ID, SQRT_1, 1)); // wrong chain
        feed(swapLog(UNICHAIN, address(0xBAD), GUARD_ID, SQRT_1, 1)); // wrong PoolManager
        feed(swapLog(UNICHAIN, UNI_PM, LEAD_ID, SQRT_1, 1)); // wrong pool
        assertEq(rc.guardedSqrtPriceX96(), 0);
    }

    function test_invertedLeadPoolIsNormalised() public {
        FeeReflexHoldReactive inv = deploy(true);
        uint160 p = sqrtFromBps(200);
        vm.startPrank(SYSTEM);
        inv.react(swapLog(BASE, BASE_PM, LEAD_ID, FeeMath.invertSqrtPrice(p), 1));
        vm.stopPrank();
        assertApproxEqRel(inv.leadSqrtPriceX96(), p, 1e9);
    }

    // ------------------------------------------------------------------ gas (paid in REACT on Lasna)
    /// Gas of react() for the two paths that dominate cost on a busy lead pool: a swap that does
    /// NOT trigger a callback (most of them, thanks to de-duplication) and one that does.
    function test_gas_react() public {
        guarded(SQRT_1);
        lead(sqrtFromBps(200), 1); // warm up: first push

        IReactive.LogRecord memory quiet = swapLog(BASE, BASE_PM, LEAD_ID, sqrtFromBps(201), 2);
        vm.prank(SYSTEM);
        uint256 g0 = gasleft();
        rc.react(quiet);
        uint256 quietGas = g0 - gasleft();

        IReactive.LogRecord memory push = swapLog(BASE, BASE_PM, LEAD_ID, sqrtFromBps(300), 3);
        vm.prank(SYSTEM);
        g0 = gasleft();
        rc.react(push);
        uint256 pushGas = g0 - gasleft();

        emit log_named_uint("react(): lead swap, no callback", quietGas);
        emit log_named_uint("react(): lead swap, callback requested", pushGas);
        assertEq(sys.callbackCount(), 2);
    }

    function test_hookConfirmationIsRecorded() public {
        IReactive.LogRecord memory l;
        l.chainId = UNICHAIN;
        l.contractAddress = HOOK;
        l.topic0 = uint256(keccak256("ReferenceSet(bytes32,uint160,uint256,uint256,uint256)"));
        l.topic1 = uint256(GUARD_ID);
        l.data = abi.encode(sqrtFromBps(200), uint256(42), uint256(0), uint256(0));
        feed(l);
        assertEq(rc.confirmedRef(), sqrtFromBps(200));
    }

    function test_confirmationFromAnotherContractIsIgnored() public {
        IReactive.LogRecord memory l;
        l.chainId = UNICHAIN;
        l.contractAddress = address(0xBAD); // same event, wrong emitter
        l.topic0 = uint256(keccak256("ReferenceSet(bytes32,uint160,uint256,uint256,uint256)"));
        l.data = abi.encode(sqrtFromBps(200), uint256(42), uint256(0), uint256(0));
        feed(l);
        assertEq(rc.confirmedRef(), 0);
    }

    function test_confirmationFromAnotherChainIsIgnored() public {
        IReactive.LogRecord memory l;
        l.chainId = BASE; // same address and event, wrong chain
        l.contractAddress = HOOK;
        l.topic0 = uint256(keccak256("ReferenceSet(bytes32,uint160,uint256,uint256,uint256)"));
        l.data = abi.encode(sqrtFromBps(200), uint256(42), uint256(0), uint256(0));
        feed(l);
        assertEq(rc.confirmedRef(), 0);
    }

    function test_coverDebtIsCallable() public {
        vm.deal(address(rc), 1 ether);
        rc.coverDebt(); // MockSystem reports zero debt: must not revert or move funds
        assertEq(address(rc).balance, 1 ether);
    }

    function test_rejectsBadTuning() public {
        vm.expectRevert(FeeReflexHoldReactive.BadTuning.selector);
        new FeeReflexHoldReactive(
            FeeReflexHoldReactive.Pools(BASE, BASE_PM, LEAD_ID, UNICHAIN, UNI_PM, GUARD_ID, HOOK, false),
            FeeReflexHoldReactive.Tuning({
                triggerGapBps: 30, resendDeltaBps: 10, refreshSeconds: 60, refTtlSeconds: 60, holdSeconds: 6
            })
        );
    }

    // ------------------------------------------------------------------ bots that trade before the warning
    /// Logs of two chains can reach Lasna in any order. If the bot's trade arrives before the Base move that caused
    /// it, our pool already shows the new price and there is no gap left to see.
    function test_botTradeSeenFirst_stillSendsTheWarning() public {
        guarded(SQRT_1);
        vm.warp(block.timestamp + 100);
        guarded(sqrtFromBps(190)); // the bot has moved our pool...
        lead(sqrtFromBps(200), 10); // ...and only now we hear about Base
        assertEq(sys.callbackCount(), 1);
        lead(sqrtFromBps(201), 11);
        assertEq(sys.callbackCount(), 1, "still only one warning per move");
    }

    function test_botTradeLateInAWindow_stillSendsTheWarning() public {
        guarded(SQRT_1);
        uint256 t = 1000; // fixed: the optimizer may read block.timestamp again after a warp
        vm.warp(t);
        guarded(sqrtFromBps(1)); // an ordinary trade
        vm.warp(t + 5);
        guarded(sqrtFromBps(190)); // the bot
        vm.warp(t + 10);
        lead(sqrtFromBps(200), 10);
        assertEq(sys.callbackCount(), 1);
    }

    function test_tradesAfterTheBot_dontHideTheMove() public {
        guarded(SQRT_1);
        vm.warp(1000);
        guarded(sqrtFromBps(190)); // the bot
        vm.warp(1001);
        guarded(sqrtFromBps(191)); // someone else, before we hear about Base
        lead(sqrtFromBps(200), 10);
        assertEq(sys.callbackCount(), 1);
    }

    function test_oldTrades_areForgotten() public {
        guarded(SQRT_1);
        uint256 t = 1000; // fixed: the optimizer may read block.timestamp again after a warp
        vm.warp(t);
        guarded(sqrtFromBps(190));
        vm.warp(t + 12); // every hold opened by then has ended
        lead(sqrtFromBps(200), 10);
        assertEq(sys.callbackCount(), 0);
    }

    function test_ordinaryTrades_sendNothing() public {
        lead(SQRT_1, 1); // the first price is always sent, because our pool is unknown
        guarded(SQRT_1);
        uint256 t = 1000; // fixed: the optimizer may read block.timestamp again after a warp
        for (uint256 i; i < 10; i++) {
            vm.warp(t + i);
            guarded(sqrtFromBps(int256(i % 5)));
            lead(sqrtFromBps(int256(i % 5)), 10 + i);
        }
        assertEq(sys.callbackCount(), 1);
    }
}
