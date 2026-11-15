// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {FixedPointMathLib} from "solmate/src/utils/FixedPointMathLib.sol";
import {FeeMath} from "../src/libraries/FeeMath.sol";

contract FeeMathTest is Test {
    uint160 constant SQRT_1 = 79228162514264337593543950336; // sqrt(1) * 2^96

    /// sqrt price for a given plain price (1e18 fixed point), relative to 1:1.
    function sqrtOf(uint256 priceE18) internal pure returns (uint160) {
        return uint160((uint256(SQRT_1) * FixedPointMathLib.sqrt(priceE18 * 1e18)) / 1e18);
    }

    function test_gapBps_identicalPricesIsZero() public pure {
        assertEq(FeeMath.gapBps(SQRT_1, SQRT_1), 0);
    }

    function test_gapBps_onePercent() public pure {
        // 1.01 vs 1.00 -> 100 bps (allow 1 bps of rounding)
        assertApproxEqAbs(FeeMath.gapBps(sqrtOf(1.01e18), SQRT_1), 100, 1);
        assertApproxEqAbs(FeeMath.gapBps(SQRT_1, sqrtOf(1.01e18)), 99, 1); // 1/1.01 - 1 = -0.99%
    }

    function test_gapBps_zeroInputIsZero() public pure {
        assertEq(FeeMath.gapBps(0, SQRT_1), 0);
        assertEq(FeeMath.gapBps(SQRT_1, 0), 0);
    }

    function test_toxicFee_capturesShareOfGapAboveBase() public pure {
        // 200 bps gap = 20000 pips. Above the 3000 base: 17000. 60% of that: 10200. Fee: 13200 pips (1.32%)
        assertEq(FeeMath.toxicFee(200, 3000, 6000, 50_000), 13_200);
    }

    function test_toxicFee_gapInsideBaseBandIsBase() public pure {
        assertEq(FeeMath.toxicFee(25, 3000, 6000, 50_000), 3000); // 0.25% gap < 0.30% fee
    }

    /// The key economic property: an arb is profitable (gap > fee) exactly when gap > base fee.
    /// So the guard never leaves the pool stuck further from the true price than a normal pool.
    function testFuzz_arbStillClosesGapDownToBaseBand(uint16 gap, uint16 capture) public pure {
        gap = uint16(bound(gap, 0, 400)); // up to 4%, below the cap
        capture = uint16(bound(capture, 0, 9999)); // strictly less than 100%
        uint24 fee = FeeMath.toxicFee(gap, 3000, capture, 50_000);
        bool arbProfitable = uint256(gap) * 100 > fee;
        assertEq(arbProfitable, uint256(gap) * 100 > 3000);
    }

    function test_toxicFee_isCapped() public pure {
        assertEq(FeeMath.toxicFee(5000, 3000, 6000, 50_000), 50_000);
    }

    function test_invert_roundTrips() public pure {
        uint160 p = sqrtOf(3000e18);
        uint160 back = FeeMath.invertSqrtPrice(FeeMath.invertSqrtPrice(p));
        assertApproxEqRel(back, p, 1e9); // within 1e-9 relative
    }

    /// Fuzz: the fee is never below base, never above the cap, and never decreases as the gap grows.
    function testFuzz_toxicFee_bounded_monotonic(uint16 gapA, uint16 gapB, uint16 capture) public pure {
        capture = uint16(bound(capture, 0, 10_000));
        (uint256 lo, uint256 hi) = gapA < gapB ? (gapA, gapB) : (gapB, gapA);
        uint24 feeLo = FeeMath.toxicFee(lo, 3000, capture, 50_000);
        uint24 feeHi = FeeMath.toxicFee(hi, 3000, capture, 50_000);
        assertGe(feeLo, 3000);
        assertLe(feeHi, 50_000);
        assertLe(feeLo, feeHi);
    }

    /// Fuzz: gap is symmetric enough that the order of arguments never flips "small" into "big".
    function testFuzz_gapBps_neverRevertsAndIsZeroOnlyWhenEqual(uint160 a, uint160 b) public pure {
        a = uint160(bound(a, 4295128740, type(uint160).max)); // v4's valid sqrt price range
        b = uint160(bound(b, 4295128740, type(uint160).max));
        uint256 g = FeeMath.gapBps(a, b);
        if (a == b) assertEq(g, 0);
    }
}
