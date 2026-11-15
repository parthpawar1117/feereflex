// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "v4-core/src/types/BeforeSwapDelta.sol";
import {FeeMath} from "./libraries/FeeMath.sol";

/// @dev The Reactive callback proxy on the destination chain. reactive-lib-omni ships this
///      interface, but its pragma (^0.8.29) can't compile next to PoolManager (=0.8.26), so we
///      declare the one function we need ourselves.
interface ICallbackProxy {
    function debt(address contract_) external view returns (uint256);
}

/// @title FeeReflexHook
/// @notice Uniswap v4 hook (Unichain Sepolia) that makes arbitrageurs pay LPs for stale prices.
///
/// How it works:
///  1. A reactive contract on Reactive Network watches a "lead" pool on another chain. When that
///     pool's price moves away from ours, it calls `setReference()` here through the Reactive
///     callback proxy (~1-2 s after the move).
///  2. On every swap, `beforeSwap` compares our pool price to that reference price:
///       - swap moves our price TOWARD the reference -> it's (almost certainly) an arb exploiting
///         our stale price -> charge baseFee + captureBps% of the gap.
///       - swap moves price AWAY from the reference  -> normal user flow -> charge baseFee.
///  3. References expire after `refTtl` seconds, so if the reactive side ever stops, the pool
///     falls back to a normal fixed-fee pool. Fail-safe, never fail-stuck.
///
/// Hook permissions (encoded in the low bits of this contract's ADDRESS, v4's design):
///   beforeInitialize: refuse pools that don't use dynamic fees (our override would be ignored)
///   beforeSwap:       price each swap
contract FeeReflexHook is IHooks {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;
    using LPFeeLibrary for uint24;

    // ------------------------------------------------------------------ errors
    error NotPoolManager();
    error NotCallbackProxy();
    error NotReactive();
    error NotOwner();
    error ReactiveAlreadySet();
    error HookNotImplemented();
    error MustUseDynamicFee();
    error BadConfig();
    error TransferFailed();
    error ZeroAddress();

    // ------------------------------------------------------------------ events
    /// @param originBlock    block on the lead chain whose swap moved the price
    /// @param reactTimestamp Lasna block.timestamp when the reactive contract decided
    event ReferenceSet(
        PoolId indexed id, uint160 refSqrtPriceX96, uint256 originBlock, uint256 reactTimestamp, uint256 setAt
    );
    /// @notice A callback arrived out of order (an older lead block than the one we hold).
    event ReferenceIgnored(PoolId indexed id, uint256 originBlock, uint256 currentOriginBlock);
    /// @notice Emitted on every swap: the raw data for our LP-savings dashboard and benchmarks.
    event FeeApplied(PoolId indexed id, bool zeroForOne, bool toxic, uint24 fee, uint256 gapBps);
    event ConfigUpdated(Config config);
    event ReactiveSet(address reactive);

    // ------------------------------------------------------------------ types
    struct Config {
        uint24 baseFee; // normal fee in pips (3000 = 0.30%)
        uint24 maxFee; // cap for toxic swaps in pips (50000 = 5%)
        uint16 captureBps; // share of the gap charged to toxic swaps (6000 = 60%)
        uint16 minGapBps; // ignore gaps smaller than this (noise)
        uint16 maxTrustedGapBps; // distrust references implying a bigger gap (manipulated lead pool)
        uint32 refTtl; // seconds a reference stays valid
    }

    struct Reference {
        uint160 sqrtPriceX96;
        uint48 setAt; // timestamp, NOT block number: Base Sepolia makes 5 blocks/s
        uint48 originBlock;
    }

    // ------------------------------------------------------------------ storage
    IPoolManager public immutable poolManager;
    address public immutable callbackProxy;
    address public immutable owner;
    /// @notice The reactive contract on Lasna allowed to set references. Set once after deploy,
    ///         because the reactive contract needs THIS address in its constructor (chicken & egg).
    address public reactive;
    Config public config;
    mapping(PoolId => Reference) public refs;

    /// @param owner_ Passed explicitly, NOT msg.sender: the hook is deployed through the CREATE2
    ///        factory (needed to mine its address), so msg.sender here would be the factory and
    ///        nobody could ever call setReactive().
    constructor(IPoolManager poolManager_, address callbackProxy_, address owner_, Config memory config_) {
        if (address(poolManager_) == address(0) || callbackProxy_ == address(0) || owner_ == address(0)) {
            revert ZeroAddress();
        }
        poolManager = poolManager_;
        callbackProxy = callbackProxy_;
        owner = owner_;
        _setConfig(config_);
        // Reverts unless this contract was deployed at an address whose low bits match exactly
        // these permissions. Catches a mis-mined deploy address before it can be used.
        Hooks.validateHookPermissions(
            IHooks(address(this)),
            Hooks.Permissions({
                beforeInitialize: true,
                afterInitialize: false,
                beforeAddLiquidity: false,
                afterAddLiquidity: false,
                beforeRemoveLiquidity: false,
                afterRemoveLiquidity: false,
                beforeSwap: true,
                afterSwap: false,
                beforeDonate: false,
                afterDonate: false,
                beforeSwapReturnDelta: false,
                afterSwapReturnDelta: false,
                afterAddLiquidityReturnDelta: false,
                afterRemoveLiquidityReturnDelta: false
            })
        );
    }

    // ------------------------------------------------------------------ admin
    function setReactive(address reactive_) external {
        if (msg.sender != owner) revert NotOwner();
        if (reactive != address(0)) revert ReactiveAlreadySet();
        if (reactive_ == address(0)) revert ZeroAddress();
        reactive = reactive_;
        emit ReactiveSet(reactive_);
    }

    function setConfig(Config calldata config_) external {
        if (msg.sender != owner) revert NotOwner();
        _setConfig(config_);
    }

    function _setConfig(Config memory c) internal {
        if (
            c.baseFee > c.maxFee || c.maxFee > 100_000 || c.captureBps > 10_000 || c.refTtl == 0
                || c.maxTrustedGapBps <= c.minGapBps
        ) {
            revert BadConfig();
        }
        config = c;
        emit ConfigUpdated(c);
    }

    // ------------------------------------------------------------------ reactive callback
    /// @notice Called by the Reactive callback proxy.
    /// @param rvmId Overwritten by the proxy with the address of the reactive contract that
    ///              requested this callback. Whatever the reactive side put here is replaced,
    ///              which is what makes this check trustworthy.
    function setReference(
        address rvmId,
        PoolId id,
        uint160 refSqrtPriceX96,
        uint256 originBlock,
        uint256 reactTimestamp
    ) external {
        if (msg.sender != callbackProxy) revert NotCallbackProxy();
        if (rvmId != reactive || rvmId == address(0)) revert NotReactive();

        // Callbacks are separate transactions and can land out of order. Never let an older
        // lead-chain observation overwrite a newer one.
        Reference storage r = refs[id];
        if (originBlock < r.originBlock) {
            emit ReferenceIgnored(id, originBlock, r.originBlock);
            return;
        }
        // Safe: uint48 holds timestamps and block numbers for millions of years.
        // forge-lint: disable-next-line(unsafe-typecast)
        refs[id] = Reference(refSqrtPriceX96, uint48(block.timestamp), uint48(originBlock));
        emit ReferenceSet(id, refSqrtPriceX96, originBlock, reactTimestamp, block.timestamp);
    }

    // ------------------------------------------------------------------ fee logic
    /// @notice The fee a swap in this direction would pay right now. Public so dashboards and
    ///         arbitrage simulations can quote it without swapping.
    function quoteFee(PoolId id, bool zeroForOne) public view returns (uint24 fee, bool toxic, uint256 gap) {
        Config memory c = config;
        Reference memory r = refs[id];
        // Timestamps on purpose: the hackathon rules ask for time, not block counts (Base makes
        // 5 blocks/s). A sequencer nudging the clock by a second doesn't matter for a 60 s TTL.
        // forge-lint: disable-next-line(block-timestamp)
        if (r.sqrtPriceX96 == 0 || block.timestamp > uint256(r.setAt) + c.refTtl) {
            return (c.baseFee, false, 0);
        }

        (uint160 current,,,) = poolManager.getSlot0(id);
        gap = FeeMath.gapBps(r.sqrtPriceX96, current);
        if (gap < c.minGapBps) return (c.baseFee, false, gap);
        // Fail open: a gap this large in seconds is more likely a manipulated (thin) lead pool than
        // a real move. Charging normal users up to maxFee on a fake signal is worse than letting a
        // genuine crash be arbitraged at the base fee, which is just today's status quo.
        if (gap > c.maxTrustedGapBps) return (c.baseFee, false, gap);

        // zeroForOne sells token0, which pushes the price (token1 per token0) DOWN.
        // So it moves toward the reference only when the reference is below the current price.
        bool towardRef = zeroForOne ? r.sqrtPriceX96 < current : r.sqrtPriceX96 > current;
        if (!towardRef) return (c.baseFee, false, gap);

        return (FeeMath.toxicFee(gap, c.baseFee, c.captureBps, c.maxFee), true, gap);
    }

    // ------------------------------------------------------------------ v4 hook entry points
    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        _;
    }

    function beforeInitialize(address, PoolKey calldata key, uint160) external view onlyPoolManager returns (bytes4) {
        if (!key.fee.isDynamicFee()) revert MustUseDynamicFee();
        return IHooks.beforeInitialize.selector;
    }

    function beforeSwap(address, PoolKey calldata key, IPoolManager.SwapParams calldata params, bytes calldata)
        external
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        PoolId id = key.toId();
        (uint24 fee, bool toxic, uint256 gap) = quoteFee(id, params.zeroForOne);
        // The only external call before this is a read-only extsload on the PoolManager.
        // forge-lint: disable-next-line(reentrancy-events)
        emit FeeApplied(id, params.zeroForOne, toxic, fee, gap);
        // OVERRIDE_FEE_FLAG tells the PoolManager "use this fee for this swap only".
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, fee | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    // ------------------------------------------------------------------ paying for callbacks
    /// @notice Reactive bills the destination contract for each callback it delivers. The proxy
    ///         pulls payment through `pay()`; unpaid debt blocks future callbacks, so keep this
    ///         contract funded with a little ETH.
    receive() external payable {}

    function pay(uint256 amount) external {
        if (msg.sender != callbackProxy) revert NotCallbackProxy();
        _send(payable(callbackProxy), amount);
    }

    function coverDebt() external {
        _send(payable(callbackProxy), ICallbackProxy(callbackProxy).debt(address(this)));
    }

    function withdraw(uint256 amount) external {
        if (msg.sender != owner) revert NotOwner();
        _send(payable(owner), amount);
    }

    function _send(address payable to, uint256 amount) internal {
        if (amount == 0) return;
        // `to` is only ever the callback proxy or the owner (see callers), never user input.
        // forge-lint: disable-next-line(arbitrary-send-eth)
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // ------------------------------------------------------------------ unused hook functions
    // IHooks requires every function to exist. The PoolManager never calls these because the
    // matching permission bits are 0 in our address, but revert anyway as a safety net.
    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function beforeAddLiquidity(address, PoolKey calldata, IPoolManager.ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        bytes calldata
    ) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function afterSwap(address, PoolKey calldata, IPoolManager.SwapParams calldata, BalanceDelta, bytes calldata)
        external
        pure
        returns (bytes4, int128)
    {
        revert HookNotImplemented();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }
}
