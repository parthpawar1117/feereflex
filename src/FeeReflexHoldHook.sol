// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "v4-core/src/types/BeforeSwapDelta.sol";
import {FeeMath} from "./libraries/FeeMath.sol";

interface ICallbackProxy {
    function debt(address contract_) external view returns (uint256);
}

/// @title FeeReflexHoldHook
/// @notice Uniswap v4 hook that charges a bot for a stale price even when the bot trades before the warning arrives.
///
/// FeeReflexHook raises the fee once a warning about the lead pool has landed. On real pools most bots trade first.
/// So this hook also keeps a small share of every swap (0.10%) for a few seconds (6):
///  1. The swap happens as usual. The hook keeps the share and remembers the price before the swap and the fee paid.
///  2. Warnings keep landing through `setReference()`. Each one says what the lead price was and when it was made.
///  3. When the time is over, the hook looks for the newest lead price made no later than the swap that landed in
///     that time. If that price asks for a higher fee, the difference is taken from the share, for LPs. The rest, for
///     most traders all of it, goes back to the trader.
///
/// The idea of holding back part of a swap comes from Hikae (github.com/danelerr/hikae).
///
/// Who settles: the next swap, the next warning, or anyone through `settle()`.
/// Who can change the rules: nobody. All settings are immutable.
contract FeeReflexHoldHook is IHooks, IUnlockCallback {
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
    error NativeCurrencyNotSupported();
    error BadConfig();
    error TransferFailed();
    error ZeroAddress();

    // ------------------------------------------------------------------ events
    event ReferenceSet(
        PoolId indexed id, uint160 refSqrtPriceX96, uint256 originBlock, uint256 reactTimestamp, uint256 setAt
    );
    event ReferenceIgnored(PoolId indexed id, uint256 originBlock, uint256 currentOriginBlock);
    event FeeApplied(PoolId indexed id, bool zeroForOne, bool toxic, uint24 fee, uint256 gapBps);
    event HoldOpened(
        PoolId indexed id, uint256 indexed holdId, address indexed trader, Currency currency, uint256 amount
    );
    event HoldSettled(
        PoolId indexed id, uint256 indexed holdId, address indexed trader, uint256 refund, uint256 lateFee
    );
    event LateFeesPaidToLPs(PoolId indexed id, uint256 amount0, uint256 amount1);
    event ReactiveSet(address reactive);

    // ------------------------------------------------------------------ types
    struct Config {
        uint24 baseFee; // normal fee in pips (3000 = 0.30%)
        uint24 maxFee; // cap for toxic swaps in pips
        uint16 captureBps; // share of the gap charged to toxic swaps (6000 = 60%)
        uint16 minGapBps; // ignore gaps smaller than this (noise)
        uint16 maxTrustedGapBps; // distrust references implying a bigger gap (manipulated lead pool)
        uint32 refTtl; // seconds a reference stays valid
        uint24 holdPips; // share of each swap kept back (1000 = 0.10%)
        uint32 holdSeconds; // for how long
    }

    /// @notice Turns a lead block number into a time. Reactive's log records carry a block number but no timestamp,
    ///         and Base makes blocks on a fixed schedule.
    struct LeadClock {
        uint48 anchorBlock;
        uint48 anchorMs;
        uint16 blockMs;
        uint16 swapLagMs; // how far this chain's block timestamps run behind the lead chain's
    }

    struct Reference {
        uint160 sqrtPriceX96;
        uint48 setAt;
        uint48 originBlock;
    }

    /// @dev One storage slot, so a warning costs one new slot however many holds are open.
    struct Warning {
        uint160 sqrtPriceX96;
        uint48 madeAtMs; // when the price was made on the lead chain
        uint48 landedAt; // when the warning arrived here, in seconds
    }

    /// @dev Two storage slots.
    struct Hold {
        address trader;
        uint48 swappedAt;
        uint48 firstWarning; // number of warnings that had landed before the swap
        uint128 priceBefore; // sqrtPriceX96 >> 32; the smallest price v4 allows is 2^32
        uint96 amount;
        uint24 feePaid;
        uint8 flags;
    }

    struct Counters {
        uint48 nextHold;
        uint48 oldestHold;
        uint48 warnings;
    }

    struct LateFees {
        uint128 amount0;
        uint128 amount1;
    }

    uint8 internal constant ZERO_FOR_ONE = 1;
    uint8 internal constant HELD_CURRENCY0 = 2;
    uint256 internal constant SETTLE_PER_SWAP = 2;
    uint256 internal constant SETTLE_PER_WARNING = 2;
    /// @dev Warnings read per hold. Lasna makes about one block a second, so far fewer land in 6 s.
    uint256 internal constant MAX_WARNINGS_READ = 32;

    // ------------------------------------------------------------------ storage
    /// @notice The reactive contract allowed to set references. Set once after deploy.
    address public reactive;
    mapping(PoolId => Reference) public refs;
    mapping(PoolId => PoolKey) internal keys;
    mapping(PoolId => Counters) public counters;
    mapping(PoolId => mapping(uint256 => Warning)) public warnings;
    mapping(PoolId => mapping(uint256 => Hold)) public holds;
    /// @notice Taken from holds and not yet paid to LPs.
    mapping(PoolId => LateFees) public lateFees;

    IPoolManager public immutable poolManager;
    address public immutable callbackProxy;
    address public immutable owner;
    uint24 public immutable baseFee;
    uint24 public immutable maxFee;
    uint16 public immutable captureBps;
    uint16 public immutable minGapBps;
    uint16 public immutable maxTrustedGapBps;
    uint32 public immutable refTtl;
    uint24 public immutable holdPips;
    uint32 public immutable holdSeconds;
    uint48 public immutable leadAnchorBlock;
    uint48 public immutable leadAnchorMs;
    uint16 public immutable leadBlockMs;
    uint16 public immutable swapLagMs;

    constructor(
        IPoolManager poolManager_,
        address callbackProxy_,
        address owner_,
        Config memory c,
        LeadClock memory clock
    ) {
        if (address(poolManager_) == address(0) || callbackProxy_ == address(0) || owner_ == address(0)) {
            revert ZeroAddress();
        }
        if (
            c.baseFee > c.maxFee || c.maxFee > 100_000 || c.captureBps > 10_000 || c.refTtl == 0
                || c.maxTrustedGapBps <= c.minGapBps || c.holdPips == 0 || c.holdPips > 10_000 || c.holdSeconds == 0
                || c.holdSeconds > 60 || clock.blockMs == 0 || clock.swapLagMs > 2000
        ) revert BadConfig();
        poolManager = poolManager_;
        callbackProxy = callbackProxy_;
        owner = owner_;
        baseFee = c.baseFee;
        maxFee = c.maxFee;
        captureBps = c.captureBps;
        minGapBps = c.minGapBps;
        maxTrustedGapBps = c.maxTrustedGapBps;
        refTtl = c.refTtl;
        holdPips = c.holdPips;
        holdSeconds = c.holdSeconds;
        leadAnchorBlock = clock.anchorBlock;
        leadAnchorMs = clock.anchorMs;
        leadBlockMs = clock.blockMs;
        swapLagMs = clock.swapLagMs;
        Hooks.validateHookPermissions(
            IHooks(address(this)),
            Hooks.Permissions({
                beforeInitialize: true, // refuse pools the hook can't work with
                afterInitialize: false,
                beforeAddLiquidity: false,
                afterAddLiquidity: false,
                beforeRemoveLiquidity: false,
                afterRemoveLiquidity: false,
                beforeSwap: true, // price each swap
                afterSwap: true, // keep the share
                beforeDonate: false,
                afterDonate: false,
                beforeSwapReturnDelta: false,
                afterSwapReturnDelta: true, // the share changes what the trader receives or pays
                afterAddLiquidityReturnDelta: false,
                afterRemoveLiquidityReturnDelta: false
            })
        );
    }

    function setReactive(address reactive_) external {
        if (msg.sender != owner) revert NotOwner();
        if (reactive != address(0)) revert ReactiveAlreadySet();
        if (reactive_ == address(0)) revert ZeroAddress();
        reactive = reactive_;
        emit ReactiveSet(reactive_);
    }

    // ------------------------------------------------------------------ reactive callback
    /// @notice Called by the Reactive callback proxy with a price of the lead pool.
    /// @param rvmId Replaced by the proxy with the address of the reactive contract that asked for this call.
    function setReference(
        address rvmId,
        PoolId id,
        uint160 refSqrtPriceX96,
        uint256 originBlock,
        uint256 reactTimestamp
    ) external {
        if (msg.sender != callbackProxy) revert NotCallbackProxy();
        if (rvmId != reactive || rvmId == address(0)) revert NotReactive();

        // Callbacks can land out of order. Keeping only newer prices also keeps `warnings` sorted by time.
        Reference storage r = refs[id];
        if (originBlock < r.originBlock) {
            emit ReferenceIgnored(id, originBlock, r.originBlock);
            return;
        }
        // Safe narrowing below: timestamps in s or ms and block numbers fit uint48 for thousands of years.
        // forge-lint: disable-next-line(unsafe-typecast)
        refs[id] = Reference(refSqrtPriceX96, uint48(block.timestamp), uint48(originBlock));
        warnings[id][counters[id].warnings++] =
        // forge-lint: disable-next-line(unsafe-typecast)
        Warning(refSqrtPriceX96, uint48(leadTimeMs(originBlock)), uint48(block.timestamp));
        emit ReferenceSet(id, refSqrtPriceX96, originBlock, reactTimestamp, block.timestamp);

        // The price is saved. Settling is extra work that must never undo it, so a failure is ignored; anyone can
        // still settle. This is the only place that pays LPs: see `_payLPs`.
        try poolManager.unlock(abi.encode(id, SETTLE_PER_WARNING, true)) {} catch {}
    }

    /// @notice When the lead chain made this block, in ms.
    function leadTimeMs(uint256 originBlock) public view returns (uint256) {
        if (originBlock < leadAnchorBlock) return leadAnchorMs;
        return leadAnchorMs + (originBlock - leadAnchorBlock) * leadBlockMs;
    }

    // ------------------------------------------------------------------ fee logic
    /// @notice The fee a swap in this direction would pay right now, not counting the share that is held back.
    function quoteFee(PoolId id, bool zeroForOne) public view returns (uint24 fee, bool toxic, uint256 gap) {
        (uint160 current,,,) = poolManager.getSlot0(id);
        return _liveFee(id, current, zeroForOne);
    }

    function _liveFee(PoolId id, uint160 current, bool zeroForOne) internal view returns (uint24, bool, uint256) {
        Reference memory r = refs[id];
        // forge-lint: disable-next-line(block-timestamp)
        if (r.sqrtPriceX96 == 0 || block.timestamp > uint256(r.setAt) + refTtl) return (baseFee, false, 0);
        return _fee(r.sqrtPriceX96, current, zeroForOne);
    }

    /// @dev The fee for a swap that starts at `current` when the lead price is `ref`.
    function _fee(uint160 ref, uint160 current, bool zeroForOne)
        internal
        view
        returns (uint24 fee, bool toxic, uint256 gap)
    {
        gap = FeeMath.gapBps(ref, current);
        // Noise, or so large that the lead pool was probably manipulated: charge the normal fee.
        if (gap < minGapBps || gap > maxTrustedGapBps) return (baseFee, false, gap);
        // Selling token0 pushes the price down, so it moves toward the reference only if that is lower.
        bool towardRef = zeroForOne ? ref < current : ref > current;
        if (!towardRef) return (baseFee, false, gap);
        return (FeeMath.toxicFee(gap, baseFee, captureBps, maxFee), true, gap);
    }

    // ------------------------------------------------------------------ v4 hook entry points
    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        _;
    }

    function beforeInitialize(address, PoolKey calldata key, uint160) external onlyPoolManager returns (bytes4) {
        if (!key.fee.isDynamicFee()) revert MustUseDynamicFee();
        // Paying native ETH runs the recipient's code in the middle of somebody else's swap. Use WETH.
        if (key.currency0.isAddressZero()) revert NativeCurrencyNotSupported();
        keys[key.toId()] = key;
        return IHooks.beforeInitialize.selector;
    }

    function beforeSwap(address, PoolKey calldata key, IPoolManager.SwapParams calldata params, bytes calldata)
        external
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        PoolId id = key.toId();
        (uint160 current,,,) = poolManager.getSlot0(id);
        (uint24 fee, bool toxic, uint256 gap) = _liveFee(id, current, params.zeroForOne);
        // Remember both until afterSwap. Transient storage is cleared at the end of the transaction, and no other
        // contract runs between the two hook calls of a swap.
        assembly ("memory-safe") {
            tstore(0, current)
            tstore(1, fee)
        }
        // forge-lint: disable-next-line(reentrancy-events)
        emit FeeApplied(id, params.zeroForOne, toxic, fee, gap);
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, fee | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    function afterSwap(
        address sender,
        PoolKey calldata key,
        IPoolManager.SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata hookData
    ) external onlyPoolManager returns (bytes4, int128) {
        PoolId id = key.toId();
        // The side whose amount the trader did not fix: the output of an exact-input swap, the input of an
        // exact-output swap. v4 lets a hook take its share only from that side.
        bool takeFrom0 = (params.amountSpecified < 0) != params.zeroForOne;
        int256 side = takeFrom0 ? delta.amount0() : delta.amount1();
        uint256 held = (uint256(side < 0 ? -side : side) * holdPips) / 1e6;
        if (held > type(uint96).max) held = type(uint96).max;
        if (held != 0) {
            _openHold(
                id,
                takeFrom0 ? key.currency0 : key.currency1,
                held,
                params.zeroForOne,
                takeFrom0,
                _trader(sender, hookData)
            );
        }
        _settle(id, SETTLE_PER_SWAP);
        // forge-lint: disable-next-line(unsafe-typecast)
        return (IHooks.afterSwap.selector, int128(uint128(held))); // safe: held fits uint96
    }

    function _openHold(PoolId id, Currency currency, uint256 held, bool zeroForOne, bool takeFrom0, address trader)
        internal
    {
        uint160 priceBefore;
        uint24 feePaid;
        assembly ("memory-safe") {
            priceBefore := tload(0)
            feePaid := tload(1)
        }
        Counters storage n = counters[id];
        uint256 holdId = n.nextHold++;
        // forge-lint: disable-start(unsafe-typecast)
        holds[id][holdId] = Hold({
            trader: trader,
            swappedAt: uint48(block.timestamp),
            firstWarning: n.warnings,
            priceBefore: uint128(priceBefore >> 32),
            amount: uint96(held), // safe: capped by the caller
            feePaid: feePaid,
            flags: (zeroForOne ? ZERO_FOR_ONE : 0) | (takeFrom0 ? HELD_CURRENCY0 : 0)
        });
        // forge-lint: disable-end(unsafe-typecast)
        // The share stays in the PoolManager as a claim of this contract.
        poolManager.mint(address(this), currency.toId(), held);
        // forge-lint: disable-next-line(reentrancy-events)
        emit HoldOpened(id, holdId, trader, currency, held);
    }

    /// @dev Where the refund goes. v4 tells a hook only which contract called the PoolManager, and that is usually a
    ///      router. In order: the address in `hookData`, the user that the router names, the caller itself.
    function _trader(address sender, bytes calldata hookData) internal view returns (address) {
        if (hookData.length == 32) {
            // forge-lint: disable-next-line(unsafe-typecast)
            address named = address(uint160(uint256(bytes32(hookData))));
            if (named != address(0)) return named;
        }
        (bool ok, bytes memory ret) = sender.staticcall{gas: 10_000}(abi.encodeWithSignature("msgSender()"));
        if (ok && ret.length == 32) {
            // forge-lint: disable-next-line(unsafe-typecast)
            address user = address(uint160(abi.decode(ret, (uint256))));
            if (user != address(0)) return user;
        }
        return sender;
    }

    // ------------------------------------------------------------------ settling
    /// @notice Settle up to `max` holds of a pool whose time is over, oldest first. Anyone can call this.
    function settle(PoolId id, uint256 max) external returns (uint256 settled) {
        return abi.decode(poolManager.unlock(abi.encode(id, max, false)), (uint256));
    }

    function unlockCallback(bytes calldata data) external onlyPoolManager returns (bytes memory) {
        (PoolId id, uint256 max, bool payLPs) = abi.decode(data, (PoolId, uint256, bool));
        uint256 settled = _settle(id, max);
        if (payLPs) _payLPs(id);
        return abi.encode(settled);
    }

    /// @dev Needs an unlocked PoolManager.
    function _settle(PoolId id, uint256 max) internal returns (uint256 settled) {
        Counters storage n = counters[id];
        uint256 end = n.nextHold;
        for (uint256 i = n.oldestHold; settled < max && i < end; i++) {
            Hold memory h = holds[id][i];
            // forge-lint: disable-next-line(block-timestamp)
            if (block.timestamp <= uint256(h.swappedAt) + holdSeconds) break; // later holds end later
            delete holds[id][i];
            // forge-lint: disable-next-line(unsafe-typecast)
            n.oldestHold = uint48(i + 1);
            settled++;

            uint256 lateFee = _lateFee(id, h, n.warnings);
            bool is0 = h.flags & HELD_CURRENCY0 != 0;
            if (lateFee != 0) {
                // forge-lint: disable-next-line(unsafe-typecast)
                if (is0) lateFees[id].amount0 += uint128(lateFee); // safe: lateFee <= h.amount
                // forge-lint: disable-next-line(unsafe-typecast)
                else lateFees[id].amount1 += uint128(lateFee);
            }
            uint256 refund = h.amount - lateFee;
            if (refund != 0) {
                Currency currency = is0 ? keys[id].currency0 : keys[id].currency1;
                poolManager.burn(address(this), currency.toId(), refund);
                // A recipient the token refuses must not block everybody behind it. It gets a claim instead.
                try poolManager.take(currency, h.trader, refund) {}
                catch {
                    poolManager.mint(h.trader, currency.toId(), refund);
                }
            }
            // forge-lint: disable-next-line(reentrancy-events)
            emit HoldSettled(id, i, h.trader, refund, lateFee);
        }
    }

    /// @dev The fee the swap skipped because the warning had not landed yet, at most the share held back.
    function _lateFee(PoolId id, Hold memory h, uint256 landed) internal view returns (uint256) {
        uint256 end = uint256(h.firstWarning) + MAX_WARNINGS_READ;
        if (end > landed) end = landed;
        uint256 madeBy = uint256(h.swappedAt) * 1000 + swapLagMs;
        uint160 ref;
        for (uint256 i = h.firstWarning; i < end; i++) {
            Warning memory w = warnings[id][i];
            // Landed too late, or made after the swap: the trader could not have used this price.
            if (w.landedAt > uint256(h.swappedAt) + holdSeconds || w.madeAtMs > madeBy) break;
            ref = w.sqrtPriceX96;
        }
        if (ref == 0) return 0;
        (uint24 due,,) = _fee(ref, uint160(h.priceBefore) << 32, h.flags & ZERO_FOR_ONE != 0);
        if (due <= h.feePaid) return 0;
        uint256 skipped = due - h.feePaid;
        return skipped >= holdPips ? h.amount : (uint256(h.amount) * skipped) / holdPips;
    }

    /// @dev Runs only inside a Reactive callback. If `settle()` or a swap paid LPs, a bot could add liquidity, collect
    ///      its own late fee and remove the liquidity, all in one transaction.
    function _payLPs(PoolId id) internal {
        LateFees memory f = lateFees[id];
        if ((f.amount0 == 0 && f.amount1 == 0) || poolManager.getLiquidity(id) == 0) return;
        delete lateFees[id];
        PoolKey memory key = keys[id];
        if (f.amount0 != 0) poolManager.burn(address(this), key.currency0.toId(), f.amount0);
        if (f.amount1 != 0) poolManager.burn(address(this), key.currency1.toId(), f.amount1);
        poolManager.donate(key, f.amount0, f.amount1, "");
        // forge-lint: disable-next-line(reentrancy-events)
        emit LateFeesPaidToLPs(id, f.amount0, f.amount1);
    }

    // ------------------------------------------------------------------ paying for callbacks
    receive() external payable {}

    function pay(uint256 amount) external {
        if (msg.sender != callbackProxy) revert NotCallbackProxy();
        _send(payable(callbackProxy), amount);
    }

    function coverDebt() external {
        _send(payable(callbackProxy), ICallbackProxy(callbackProxy).debt(address(this)));
    }

    /// @notice Takes back unused callback money. Held shares and late fees are tokens in the PoolManager, out of reach.
    function withdraw(uint256 amount) external {
        if (msg.sender != owner) revert NotOwner();
        _send(payable(owner), amount);
    }

    function _send(address payable to, uint256 amount) internal {
        if (amount == 0) return;
        // forge-lint: disable-next-line(arbitrary-send-eth)
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // ------------------------------------------------------------------ unused hook functions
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

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }
}
