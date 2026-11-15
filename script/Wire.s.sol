// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {FeeReflexHook} from "../src/FeeReflexHook.sol";

/// @notice Step 4 of 4, on Unichain Sepolia: tell the hook which reactive contract it trusts.
/// This closes the chicken-and-egg loop (each contract needs the other's address).
///
///   forge script script/Wire.s.sol --rpc-url unichain_sepolia --broadcast
contract Wire is Script {
    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        string memory dir = vm.envOr("DEPLOYMENTS_DIR", string("deployments"));
        FeeReflexHook hook =
            FeeReflexHook(payable(vm.parseJsonAddress(vm.readFile(string.concat(dir, "/guarded.json")), ".hook")));
        address rc = vm.parseJsonAddress(vm.readFile(string.concat(dir, "/reactive.json")), ".reactive");

        vm.startBroadcast(pk);
        hook.setReactive(rc);
        vm.stopBroadcast();
        console2.log("hook", address(hook), "now trusts", rc);
    }
}
