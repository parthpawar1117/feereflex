// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {AbstractReactive} from "reactive-lib/base/AbstractReactive.sol";
import {ISystemContract} from "reactive-lib/interfaces/ISystemContract.sol";
import {FeeMath} from "./libraries/FeeMath.sol";

/// @title FeeReflexReactive
/// @notice Lives on Reactive Network (Lasna testnet). Watches two Uniswap v4 pools on two chains
///         and tells the FeeReflexHook on Unichain the "true" price whenever the lead pool moves.
///
/// Subscriptions (all set in the constructor, Reactive delivers matching logs to `react()`):
///   1. Lead chain    PoolManager.Swap   where topic1 == leadPoolId     -> the price signal
///   2. Guarded chain PoolManager.Swap   where topic1 == guardedPoolId  -> our own pool's price
///   3. Guarded chain FeeReflexHook.ReferenceSet                         -> delivery confirmation
///
/// Why put the decision here and not in an off-chain bot?
///   - It holds both chains' prices at once (no RPC polling, no server, no hot key).
///   - It decides WHEN a callback is worth paying for (threshold, de-duplication, refresh), so the
///     hook only gets a transaction when it matters.
///   - Base Sepolia makes a block every 200 ms; a busy pool emits many Swaps per second. Without
///     the de-duplication below we would spam one callback per swap.
contract FeeReflexReactive is AbstractReactive {
    // keccak256 of the event signatures. PoolId is a bytes32 under the hood.
    uint256 public constant SWAP_TOPIC =
        uint256(keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)"));
    uint256 public constant REFERENCE_SET_TOPIC =
        uint256(keccak256("ReferenceSet(bytes32,uint160,uint256,uint256,uint256)"));
    uint64 public constant CALLBACK_GAS = 250_000;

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
    }

    Pools public pools;
    Tuning public tuning;

    uint160 public leadSqrtPriceX96; // already converted to the guarded pool's orientation
    uint160 public guardedSqrtPriceX96;
    uint160 public lastSentRef;
    uint256 public lastSentAt;
    uint256 public lastSentOriginBlock;
    uint160 public confirmedRef; // last reference the hook confirmed it stored
    uint256 public callbacksSent;

    event LeadPrice(uint160 sqrtPriceX96, uint256 originBlock);
    event GuardedPrice(uint160 sqrtPriceX96, uint256 originBlock);
    event ReferencePushed(uint160 refSqrtPriceX96, uint256 gapBps, uint256 originBlock, uint256 reason);
    event ReferenceConfirmed(uint160 refSqrtPriceX96, uint256 originBlock);

    uint256 internal constant REASON_GAP_OPENED = 1;
    uint256 internal constant REASON_REFRESH = 2;
    uint256 internal constant REASON_DRIFT = 3;

    error BadTuning();

    constructor(Pools memory pools_, Tuning memory tuning_) payable {
        if (tuning_.refreshSeconds == 0 || tuning_.refreshSeconds >= tuning_.refTtlSeconds) revert BadTuning();
        pools = pools_;
        tuning = tuning_;
        // Topic filters: only Swaps whose indexed `id` (topic1) is OUR pool. The PoolManager is a
        // singleton for every v4 pool on a chain, so without topic1 we'd receive all of them.
        SYSTEM.subscribe(
            pools_.leadChainId,
            pools_.leadPoolManager,
            SWAP_TOPIC,
            uint256(pools_.leadPoolId),
            REACTIVE_IGNORE,
            REACTIVE_IGNORE
        );
        SYSTEM.subscribe(
            pools_.guardedChainId,
            pools_.guardedPoolManager,
            SWAP_TOPIC,
            uint256(pools_.guardedPoolId),
            REACTIVE_IGNORE,
            REACTIVE_IGNORE
        );
        SYSTEM.subscribe(
            pools_.guardedChainId,
            pools_.hook,
            REFERENCE_SET_TOPIC,
            uint256(pools_.guardedPoolId),
            REACTIVE_IGNORE,
            REACTIVE_IGNORE
        );
    }

    /// @notice Entry point. Only the Reactive system contract may call it.
    function react(LogRecord calldata log_) external onlySystem {
        Pools memory p = pools;

        if (log_.topic0 == SWAP_TOPIC) {
            (,, uint160 sqrtPriceX96,,,) = abi.decode(log_.data, (int128, int128, uint160, uint128, int24, uint24));

            if (
                log_.chainId == p.leadChainId && log_.contractAddress == p.leadPoolManager
                    && bytes32(log_.topic1) == p.leadPoolId
            ) {
                leadSqrtPriceX96 = p.leadInverted ? FeeMath.invertSqrtPrice(sqrtPriceX96) : sqrtPriceX96;
                emit LeadPrice(leadSqrtPriceX96, log_.blockNumber);
                _maybePush(p, log_.blockNumber);
            } else if (
                log_.chainId == p.guardedChainId && log_.contractAddress == p.guardedPoolManager
                    && bytes32(log_.topic1) == p.guardedPoolId
            ) {
                guardedSqrtPriceX96 = sqrtPriceX96;
                emit GuardedPrice(sqrtPriceX96, log_.blockNumber);
                // No push here: a swap on our own pool doesn't change the true price. The hook
                // already prices it against the reference it holds.
            }
        } else if (
            log_.topic0 == REFERENCE_SET_TOPIC && log_.contractAddress == p.hook && log_.chainId == p.guardedChainId
        ) {
            (uint160 ref, uint256 originBlock,,) = abi.decode(log_.data, (uint160, uint256, uint256, uint256));
            confirmedRef = ref;
            emit ReferenceConfirmed(ref, originBlock);
        }
    }

    /// @dev The decision rule, in plain words:
    ///   - If the hook currently holds a reference and the lead price has drifted away from it,
    ///     update it (keeps the hook honest, including when the lead price moves BACK).
    ///   - Else if the two pools are far enough apart, push a reference, unless we pushed one
    ///     recently that is still fresh.
    function _maybePush(Pools memory p, uint256 originBlock) internal {
        uint160 lead = leadSqrtPriceX96;
        uint160 guarded = guardedSqrtPriceX96;
        if (lead == 0 || guarded == 0) return; // need both prices before deciding anything

        Tuning memory t = tuning;
        uint256 gap = FeeMath.gapBps(lead, guarded);
        bool haveRef = lastSentRef != 0;
        uint256 drift = haveRef ? FeeMath.gapBps(lead, lastSentRef) : type(uint256).max;
        // Wall-clock seconds, not blocks: on Omni, react() runs in a regular ~1 s Lasna block.
        // forge-lint: disable-next-line(block-timestamp)
        bool alive = haveRef && block.timestamp < lastSentAt + t.refTtlSeconds; // hook still uses it
        // forge-lint: disable-next-line(block-timestamp)
        bool fresh = haveRef && block.timestamp < lastSentAt + t.refreshSeconds; // no need to refresh

        uint256 reason = 0;
        if (alive && drift >= t.resendDeltaBps) reason = REASON_DRIFT;
        else if (gap >= t.triggerGapBps && !fresh) reason = haveRef ? REASON_REFRESH : REASON_GAP_OPENED;
        if (reason == 0) return;

        lastSentRef = lead;
        lastSentAt = block.timestamp;
        lastSentOriginBlock = originBlock;
        callbacksSent++;

        // The first argument is a placeholder: the callback proxy overwrites it with this
        // contract's address, which is how the hook knows the call really came from us.
        bytes memory payload = abi.encodeWithSignature(
            "setReference(address,bytes32,uint160,uint256,uint256)",
            address(0),
            p.guardedPoolId,
            lead,
            originBlock,
            block.timestamp
        );
        // The only external party here is Reactive's own system contract (trusted, fixed address).
        // forge-lint: disable-next-line(reentrancy-events)
        emit ReferencePushed(lead, gap, originBlock, reason);
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0(p.guardedChainId, p.hook, CALLBACK_GAS, payload)
        );
    }

    /// @notice Pay any outstanding debt to the system contract from this contract's balance.
    function coverDebt() external {
        _coverDebt();
    }
}
