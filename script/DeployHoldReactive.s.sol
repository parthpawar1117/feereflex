// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Script, console2} from "forge-std/Script.sol";
import {FeeReflexHoldReactive} from "../src/FeeReflexHoldReactive.sol";

/// @notice Step 3 of 4, on Reactive Lasna: the reactive contract. Reads the addresses written by
/// steps 1 and 2, so nothing is copy-pasted by hand.
///
///   forge script script/DeployHoldReactive.s.sol --rpc-url lasna --broadcast
///
/// Compiles with 0.8.29+ (reactive-lib-omni), so it can't import the 0.8.26 libraries; chain ids
/// are repeated here on purpose.
contract DeployHoldReactive is Script {
    uint256 internal constant LASNA = 5318007;

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        string memory dir = vm.envOr("DEPLOYMENTS_DIR", string("deployments"));
        uint256 funding = vm.envOr("REACTIVE_FUNDING_WEI", uint256(1 ether)); // lREACT for react() + callbacks
        require(block.chainid == LASNA || vm.envOr("ALLOW_ANY_CHAIN", false), "not Lasna");

        string memory lead = vm.readFile(string.concat(dir, "/lead.json"));
        string memory guarded = vm.readFile(string.concat(dir, "/guarded.json"));

        // Each chain deployed its own tokens, so token order (and price orientation) can differ.
        bool inverted = keccak256(bytes(vm.parseJsonString(lead, ".token0Symbol")))
            != keccak256(bytes(vm.parseJsonString(guarded, ".token0Symbol")));
        uint32 ttl = uint32(vm.parseJsonUint(guarded, ".refTtl"));

        FeeReflexHoldReactive.Pools memory p = FeeReflexHoldReactive.Pools({
            leadChainId: vm.parseJsonUint(lead, ".chainId"),
            leadPoolManager: vm.parseJsonAddress(lead, ".poolManager"),
            leadPoolId: vm.parseJsonBytes32(lead, ".leadPool.poolId"),
            guardedChainId: vm.parseJsonUint(guarded, ".chainId"),
            guardedPoolManager: vm.parseJsonAddress(guarded, ".poolManager"),
            guardedPoolId: vm.parseJsonBytes32(guarded, ".guardedPool.poolId"),
            hook: vm.parseJsonAddress(guarded, ".hook"),
            leadInverted: inverted
        });
        FeeReflexHoldReactive.Tuning memory t = FeeReflexHoldReactive.Tuning({
            triggerGapBps: 30, // act on gaps >= 0.30% (= the base fee: smaller gaps aren't arbitrageable)
            resendDeltaBps: 10, // correct the hook when the lead drifts >= 0.10% from what it holds
            refreshSeconds: ttl / 3, // re-push an open gap well before it expires
            refTtlSeconds: ttl,
            holdSeconds: uint32(vm.parseJsonUint(guarded, ".holdSeconds"))
        });

        vm.startBroadcast(pk);
        FeeReflexHoldReactive rc = new FeeReflexHoldReactive{value: funding}(p, t);
        vm.stopBroadcast();

        vm.serializeUint("root", "chainId", block.chainid);
        vm.serializeBool("root", "leadInverted", inverted);
        vm.serializeUint("root", "funding", funding);
        string memory json = vm.serializeAddress("root", "reactive", address(rc));
        vm.writeJson(json, string.concat(dir, "/reactive.json"));
        console2.log("reactive contract", address(rc), "leadInverted", inverted);
    }
}
