// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {FullMath} from "v4-core/src/libraries/FullMath.sol";

/// @title FeeMath
/// @notice Pure math shared by both halves of FeeReflex: the reactive contract on Lasna (to decide
///         when a price gap is worth a callback) and the hook on Unichain (to price a swap).
/// @dev Uniswap stores price as sqrtPriceX96 = sqrt(token1/token0) * 2^96. We never convert to a
///      plain price: comparing two pools only needs the RATIO of their prices, and
///      priceA / priceB = (sqrtA / sqrtB)^2, so the 2^96 scale cancels out.
library FeeMath {
    uint256 internal constant ONE = 1e18; // fixed-point "1.0"
    uint256 internal constant BPS = 10_000; // 1 bps = 0.01%
    uint256 internal constant PIPS_PER_BPS = 100; // v4 fees are in pips: 1_000_000 = 100%
    uint256 internal constant MAX_SQRT_RATIO = 100e18; // clamp: a 10,000x price gap is "infinite" for us

    /// @notice Price gap between two pools in basis points: |priceA / priceB - 1| * 10_000.
    /// @dev Example: priceA = 3030, priceB = 3000 -> 100 bps (1%).
    function gapBps(uint160 sqrtA, uint160 sqrtB) internal pure returns (uint256) {
        if (sqrtA == 0 || sqrtB == 0) return 0;
        // sqrt(priceA/priceB) in 1e18 fixed point. mulDiv keeps full 512-bit precision.
        uint256 r = FullMath.mulDiv(sqrtA, ONE, sqrtB);
        if (r > MAX_SQRT_RATIO) r = MAX_SQRT_RATIO;
        uint256 ratio = (r * r) / ONE; // priceA / priceB in 1e18 fixed point
        uint256 diff = ratio > ONE ? ratio - ONE : ONE - ratio;
        return (diff * BPS) / ONE;
    }

    /// @notice Fee (in pips) charged to a swap that trades toward a known-better price.
    /// @param gap        current gap between this pool and the reference price, in bps
    /// @param baseFee    the pool's normal fee, in pips (3000 = 0.30%)
    /// @param captureBps share of the gap we try to keep for LPs (6000 = 60%)
    /// @param maxFee     hard cap, in pips
    /// @dev fee = baseFee + captureBps% * (gap - baseFee), never below baseFee.
    ///
    ///      Why only a share, and why of (gap - baseFee) rather than the whole gap?
    ///      An arbitrageur trades only while the gap is bigger than the fee. With
    ///        fee = base + c * (gap - base)
    ///      that condition is gap - base > c * (gap - base), i.e. simply gap > base.
    ///      So arbs still push the price all the way back into the normal base-fee band, exactly as
    ///      in an ordinary pool. The pool is never left stuck at a wrong price; arbs just hand
    ///      LPs c% of everything above the band.
    ///      (Charging c% of the WHOLE gap instead would make arbs stop at base / (1 - c), e.g. a
    ///      0.75% stale band for c = 60%, which hurts normal traders.)
    function toxicFee(uint256 gap, uint24 baseFee, uint16 captureBps, uint24 maxFee) internal pure returns (uint24) {
        uint256 gapPips = gap * PIPS_PER_BPS;
        if (gapPips <= baseFee) return baseFee;
        uint256 fee = uint256(baseFee) + ((gapPips - baseFee) * captureBps) / BPS;
        // forge-lint: disable-next-line(unsafe-typecast)
        return fee > maxFee ? maxFee : uint24(fee); // safe: fee <= maxFee (a uint24) in this branch
    }

    /// @notice Inverts a sqrt price: sqrt(1/p) in Q96. Used when the two pools list their tokens in
    ///         opposite order (token0 on one chain is token1 on the other).
    /// @dev sqrt(1/p) * 2^96 = 2^96 * 2^96 / (sqrt(p) * 2^96) = 2^192 / sqrtPriceX96.
    function invertSqrtPrice(uint160 sqrtPriceX96) internal pure returns (uint160) {
        if (sqrtPriceX96 == 0) return 0;
        uint256 inv = (uint256(1) << 192) / sqrtPriceX96;
        // forge-lint: disable-next-line(unsafe-typecast)
        return inv > type(uint160).max ? type(uint160).max : uint160(inv); // safe: checked above
    }
}
