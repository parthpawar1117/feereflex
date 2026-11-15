// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {FixedPointMathLib} from "solmate/src/utils/FixedPointMathLib.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {PoolModifyLiquidityTest} from "v4-core/src/test/PoolModifyLiquidityTest.sol";
import {Addresses} from "./Addresses.sol";

/// @notice Helpers shared by the deploy scripts: test tokens, pool keys, initial prices, liquidity.
library PoolSetup {
    using PoolIdLibrary for PoolKey;

    /// Full-range liquidity sized so a pool at 3000 tUSD/tETH holds ~100 tETH + ~300,000 tUSD.
    /// L = sqrt(x * y) = sqrt(100 * 300,000) ≈ 5477 (in 1e18 units). Same L works in either token order.
    uint128 internal constant LIQUIDITY = 5477e18;
    uint256 internal constant MINT_AMOUNT = 10_000_000e18;

    struct Tokens {
        MockERC20 eth;
        MockERC20 usd;
    }

    function deployTokens(address to) internal returns (Tokens memory t) {
        t.eth = new MockERC20("FeeReflex Test ETH", "tETH", 18);
        t.usd = new MockERC20("FeeReflex Test USD", "tUSD", 18);
        t.eth.mint(to, MINT_AMOUNT);
        t.usd.mint(to, MINT_AMOUNT);
    }

    /// v4 requires currency0 < currency1 by address. Which token ends up first is random per chain,
    /// which is why the reactive contract has a `leadInverted` flag.
    function key(Tokens memory t, uint24 fee, IHooks hooks) internal pure returns (PoolKey memory k) {
        (address a, address b) =
            address(t.eth) < address(t.usd) ? (address(t.eth), address(t.usd)) : (address(t.usd), address(t.eth));
        k = PoolKey({
            currency0: Currency.wrap(a),
            currency1: Currency.wrap(b),
            fee: fee,
            tickSpacing: Addresses.TICK_SPACING,
            hooks: hooks
        });
    }

    function ethIsToken0(Tokens memory t) internal pure returns (bool) {
        return address(t.eth) < address(t.usd);
    }

    /// sqrtPriceX96 for "INITIAL_PRICE tUSD per tETH", in the pool's own token order.
    /// v4 price is always token1 per token0: 3000 if tETH is token0, 1/3000 otherwise.
    function initialSqrtPrice(Tokens memory t) internal pure returns (uint160) {
        uint256 q192 = uint256(1) << 192;
        uint256 priceX192 = ethIsToken0(t) ? q192 * Addresses.INITIAL_PRICE : q192 / Addresses.INITIAL_PRICE;
        return uint160(FixedPointMathLib.sqrt(priceX192));
    }

    function addFullRange(PoolModifyLiquidityTest router, PoolKey memory k) internal {
        router.modifyLiquidity(
            k,
            IPoolManager.ModifyLiquidityParams({
                tickLower: TickMath.minUsableTick(k.tickSpacing),
                tickUpper: TickMath.maxUsableTick(k.tickSpacing),
                liquidityDelta: int256(uint256(LIQUIDITY)),
                salt: 0
            }),
            ""
        );
    }

    function approveAll(Tokens memory t, address spender) internal {
        t.eth.approve(spender, type(uint256).max);
        t.usd.approve(spender, type(uint256).max);
    }

    function token0Symbol(Tokens memory t) internal pure returns (string memory) {
        return ethIsToken0(t) ? "tETH" : "tUSD";
    }

    /// Serialises a pool into the deployment JSON under `objKey`.
    function writePool(Vm vm, string memory objKey, PoolKey memory k) internal returns (string memory) {
        vm.serializeAddress(objKey, "currency0", Currency.unwrap(k.currency0));
        vm.serializeAddress(objKey, "currency1", Currency.unwrap(k.currency1));
        vm.serializeUint(objKey, "fee", k.fee);
        vm.serializeInt(objKey, "tickSpacing", k.tickSpacing);
        vm.serializeAddress(objKey, "hooks", address(k.hooks));
        return vm.serializeBytes32(objKey, "poolId", PoolId.unwrap(k.toId()));
    }
}
