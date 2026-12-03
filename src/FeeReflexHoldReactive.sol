// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {AbstractReactive} from "reactive-lib/base/AbstractReactive.sol";
import {ISystemContract} from "reactive-lib/interfaces/ISystemContract.sol";
import {FeeMath} from "./libraries/FeeMath.sol";

/// @title FeeReflexHoldReactive
/// @notice Lives on Reactive Network (Lasna testnet). Watches two Uniswap v4 pools on two chains
///         and tells the FeeReflexHoldHook on Unichain the "true" price whenever the lead pool moves.
///
/// Subscriptions (all set in the constructor, Reactive delivers matching logs to `react()`):
///   1. Lead chain    PoolManager.Swap   where topic1 == leadPoolId     -> the price signal
///   2. Guarded chain PoolManager.Swap   where topic1 == guardedPoolId  -> our own pool's price
///   3. Guarded chain FeeReflexHoldHook.ReferenceSet                        -> delivery confirmation
///
/// Why put the decision here and not in an off-chain bot?
///   - It holds both chains' prices at once (no RPC polling, no server, no hot key).
///   - It decides WHEN a callback is worth paying for (threshold, de-duplication, refresh), so the
///     hook only gets a transaction when it matters.
///   - Base Sepolia makes a block every 200 ms; a busy pool emits many Swaps per second. Without
///     the de-duplication below we would spam one callback per swap.
///
/// Gas: every react() is paid from this contract's REACT balance, and a busy lead pool calls it
/// several times a second. So all configuration is `immutable` (read from bytecode, ~3 gas each,
/// instead of a 2,100-gas cold storage read) and the hot state is packed into few slots.
contract FeeReflexHoldReactive is AbstractReactive {
    // keccak256 of the event signatures. PoolId is a bytes32 under the hood.
    uint256 public constant SWAP_TOPIC =
        uint256(keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)"));
    uint256 public constant REFERENCE_SET_TOPIC =
        uint256(keccak256("ReferenceSet(bytes32,uint160,uint256,uint256,uint256)"));
    /// @dev The worst callback costs about 221,000 gas (test_gas_worstCallbackFitsTheLimit).
    uint64 public constant CALLBACK_GAS = 500_000;

    uint256 internal constant REASON_GAP_OPENED = 1;
    uint256 internal constant REASON_REFRESH = 2;
    uint256 internal constant REASON_DRIFT = 3;

    struct Pools {
        uint256 leadChainId;
        address leadPoolManager;
        bytes32 leadPoolId;
        uint256 guardedChainId;
        address guardedPoolManager;
        bytes32 guardedPoolId;
        address hook;
        bool leadInverted; // true if the lead pool lists the two tokens in the opposite order
    }

    struct Tuning {
        uint16 triggerGapBps; // push a reference once the pools differ by at least this much
        uint16 resendDeltaBps; // re-push if the lead price drifted this far from what we last sent
        uint32 refreshSeconds; // re-push a still-open gap before the hook's reference expires
        uint32 refTtlSeconds; // must match the hook's refTtl: how long a pushed reference stays live
        uint32 holdSeconds; // must match the hook's holdSeconds: how long it keeps a share of each swap
    }

    // ------------------------------------------------------------------ configuration (immutable)
    uint256 public immutable leadChainId;
    address public immutable leadPoolManager;
    bytes32 public immutable leadPoolId;
    uint256 public immutable guardedChainId;
    address public immutable guardedPoolManager;
    bytes32 public immutable guardedPoolId;
    address public immutable hook;
    bool public immutable leadInverted;
    uint16 public immutable triggerGapBps;
    uint16 public immutable resendDeltaBps;
    uint32 public immutable refreshSeconds;
    uint32 public immutable refTtlSeconds;
    uint32 public immutable holdSeconds;

    // ------------------------------------------------------------------ state (packed)
    // slot 0: written on every lead swap
    uint160 public leadSqrtPriceX96; // already converted to the guarded pool's orientation
    uint48 public lastSentAt;
    uint48 public callbacksSent;
    // slot 1: written on every guarded swap / lead swap
    uint160 public guardedSqrtPriceX96;
    uint64 public leadOriginBlock; // lead-chain block of the latest lead price we hold
    // slot 2: written only when we push
    uint160 public lastSentRef;
    uint64 public lastSentOriginBlock;
    // slot 3: written on delivery confirmation
    uint160 public confirmedRef; // last reference the hook confirmed it stored
    // slot 4: our pool's price before its recent trades, see `_rememberPrice`
    uint160 public guardedBefore;
    uint48 public guardedBeforeAt;

    event LeadPrice(uint160 sqrtPriceX96, uint256 originBlock);
    event GuardedPrice(uint160 sqrtPriceX96, uint256 originBlock);
    event ReferencePushed(uint160 refSqrtPriceX96, uint256 gapBps, uint256 originBlock, uint256 reason);
    event ReferenceConfirmed(uint160 refSqrtPriceX96, uint256 originBlock);

    error BadTuning();

    constructor(Pools memory p, Tuning memory t) payable {
        if (t.refreshSeconds == 0 || t.refreshSeconds >= t.refTtlSeconds) revert BadTuning();
        leadChainId = p.leadChainId;
        leadPoolManager = p.leadPoolManager;
        leadPoolId = p.leadPoolId;
        guardedChainId = p.guardedChainId;
        guardedPoolManager = p.guardedPoolManager;
        guardedPoolId = p.guardedPoolId;
        hook = p.hook;
        leadInverted = p.leadInverted;
        triggerGapBps = t.triggerGapBps;
        resendDeltaBps = t.resendDeltaBps;
        refreshSeconds = t.refreshSeconds;
        refTtlSeconds = t.refTtlSeconds;
        holdSeconds = t.holdSeconds;

        // Topic filters: only Swaps whose indexed `id` (topic1) is OUR pool. The PoolManager is a
        // singleton for every v4 pool on a chain, so without topic1 we'd receive all of them.
        SYSTEM.subscribe(
            p.leadChainId, p.leadPoolManager, SWAP_TOPIC, uint256(p.leadPoolId), REACTIVE_IGNORE, REACTIVE_IGNORE
        );
        SYSTEM.subscribe(
            p.guardedChainId,
            p.guardedPoolManager,
            SWAP_TOPIC,
            uint256(p.guardedPoolId),
            REACTIVE_IGNORE,
            REACTIVE_IGNORE
        );
        SYSTEM.subscribe(
            p.guardedChainId, p.hook, REFERENCE_SET_TOPIC, uint256(p.guardedPoolId), REACTIVE_IGNORE, REACTIVE_IGNORE
        );
    }

    /// @notice Entry point. Only the Reactive system contract may call it.
    function react(LogRecord calldata log_) external onlySystem {
        if (log_.topic0 == SWAP_TOPIC) {
            (,, uint160 sqrtPriceX96,,,) = abi.decode(log_.data, (int128, int128, uint160, uint128, int24, uint24));

            if (
                log_.chainId == leadChainId && log_.contractAddress == leadPoolManager
                    && bytes32(log_.topic1) == leadPoolId
            ) {
                uint160 lead = leadInverted ? FeeMath.invertSqrtPrice(sqrtPriceX96) : sqrtPriceX96;
                leadSqrtPriceX96 = lead;
                // forge-lint: disable-next-line(unsafe-typecast)
                leadOriginBlock = uint64(log_.blockNumber); // safe: block numbers fit uint64
                emit LeadPrice(lead, log_.blockNumber);
                _maybePush(lead, log_.blockNumber);
            } else if (
                log_.chainId == guardedChainId && log_.contractAddress == guardedPoolManager
                    && bytes32(log_.topic1) == guardedPoolId
            ) {
                _rememberPrice();
                guardedSqrtPriceX96 = sqrtPriceX96;
                emit GuardedPrice(sqrtPriceX96, log_.blockNumber);
                // The true price didn't change, but our pool may have moved away from it (normal
                // user flow). If the hook's reference has expired, re-arm it with the latest lead
                // price we know. While a fresh reference is live this is a no-op: the hook already
                // measures the gap against its live price on every swap.
                uint160 lead = leadSqrtPriceX96;
                if (lead != 0) _maybePush(lead, leadOriginBlock);
            }
        } else if (log_.topic0 == REFERENCE_SET_TOPIC && log_.contractAddress == hook && log_.chainId == guardedChainId)
        {
            (uint160 ref, uint256 originBlock,,) = abi.decode(log_.data, (uint160, uint256, uint256, uint256));
            confirmedRef = ref;
            emit ReferenceConfirmed(ref, originBlock);
        }
    }

    /// @dev Keeps our pool's price from before a trade for between one and two hold times. Logs of two chains can arrive
    ///      in any order. If a bot's trade gets here before the Base move it used, our pool already shows the new price
    ///      and the gap is gone, but the hook still holds a share of that trade and needs the Base price to settle it.
    function _rememberPrice() internal {
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < uint256(guardedBeforeAt) + holdSeconds) return;
        guardedBefore = guardedSqrtPriceX96;
        // forge-lint: disable-next-line(unsafe-typecast)
        guardedBeforeAt = uint48(block.timestamp);
    }

    /// @dev The decision rule, in plain words:
    ///   - If the hook currently holds a reference and the lead price has drifted away from it,
    ///     update it (keeps the hook honest, including when the lead price moves BACK).
    ///   - Else if the two pools are far enough apart, push a reference, unless we pushed one
    ///     recently that is still fresh.
    ///     "Far apart" also counts our pool's price from before its last few seconds of trades.
    ///   - If we've never seen a swap on our own pool, we can't measure the gap; push anyway.
    ///     The hook compares the reference with its LIVE price on every swap and ignores small
    ///     gaps, so an unneeded push costs one callback and nothing else. (Without this, the very
    ///     first price move after deployment was ignored: found in the fork rehearsal.)
    function _maybePush(uint160 lead, uint256 originBlock) internal {
        uint160 guarded = guardedSqrtPriceX96;

        uint160 sentRef = lastSentRef;
        uint256 sentAt = lastSentAt;
        bool haveRef = sentRef != 0;
        uint256 drift = haveRef ? FeeMath.gapBps(lead, sentRef) : type(uint256).max;
        // Wall-clock seconds, not blocks: on Omni, react() runs in a regular ~1 s Lasna block.
        // forge-lint: disable-next-line(block-timestamp)
        bool alive = haveRef && block.timestamp < sentAt + refTtlSeconds; // hook still uses it
        // forge-lint: disable-next-line(block-timestamp)
        bool fresh = haveRef && block.timestamp < sentAt + refreshSeconds; // no need to refresh

        uint256 gap = guarded == 0 ? type(uint16).max : FeeMath.gapBps(lead, guarded); // unknown = "open"
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < uint256(guardedBeforeAt) + 2 * uint256(holdSeconds)) {
            uint256 gapBefore = FeeMath.gapBps(lead, guardedBefore); // 0 if there is no earlier price
            if (gapBefore > gap) gap = gapBefore;
        }
        uint256 reason = 0;
        if (alive && drift >= resendDeltaBps) reason = REASON_DRIFT;
        else if (gap >= triggerGapBps && !fresh) reason = haveRef ? REASON_REFRESH : REASON_GAP_OPENED;
        if (reason == 0) return;

        // Safe narrowing: timestamps, counts and block numbers fit uint48/uint64 for millennia.
        // forge-lint: disable-next-line(unsafe-typecast)
        lastSentAt = uint48(block.timestamp);
        callbacksSent += 1;
        lastSentRef = lead;
        // forge-lint: disable-next-line(unsafe-typecast)
        lastSentOriginBlock = uint64(originBlock);

        // The first argument is a placeholder: the callback proxy overwrites it with this
        // contract's address, which is how the hook knows the call really came from us.
        bytes memory payload = abi.encodeWithSignature(
            "setReference(address,bytes32,uint160,uint256,uint256)",
            address(0),
            guardedPoolId,
            lead,
            originBlock,
            block.timestamp
        );
        // The only external party here is Reactive's own system contract (trusted, fixed address).
        // forge-lint: disable-next-line(reentrancy-events)
        emit ReferencePushed(lead, gap, originBlock, reason);
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0(guardedChainId, hook, CALLBACK_GAS, payload)
        );
    }

    /// @notice Pay any outstanding debt to the system contract from this contract's balance.
    function coverDebt() external {
        _coverDebt();
    }
}
