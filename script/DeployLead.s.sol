// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolModifyLiquidityTest} from "v4-core/src/test/PoolModifyLiquidityTest.sol";
import {Addresses} from "./lib/Addresses.sol";
import {PoolSetup} from "./lib/PoolSetup.sol";

/// @notice Step 1 of 4, on Base Sepolia: the LEAD pool, where the price moves first.
/// A plain v4 pool (0.30%, no hook) with test tokens and full-range liquidity at 3000 tUSD/tETH.
///
///   forge script script/DeployLead.s.sol --rpc-url base_sepolia --broadcast
contract DeployLead is Script {
    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address me = vm.addr(pk);
        string memory out = vm.envOr("DEPLOYMENTS_DIR", string("deployments"));
        require(block.chainid == Addresses.BASE_SEPOLIA || vm.envOr("ALLOW_ANY_CHAIN", false), "not Base Sepolia");

        IPoolManager pm = IPoolManager(Addresses.BASE_POOL_MANAGER);
        PoolModifyLiquidityTest liq = PoolModifyLiquidityTest(Addresses.BASE_MODIFY_LIQUIDITY_TEST);

        vm.startBroadcast(pk);
        PoolSetup.Tokens memory t = PoolSetup.deployTokens(me);
        PoolKey memory k = PoolSetup.key(t, Addresses.STATIC_FEE, IHooks(address(0)));
        pm.initialize(k, PoolSetup.initialSqrtPrice(t));
        PoolSetup.approveAll(t, address(liq));
        PoolSetup.approveAll(t, Addresses.BASE_SWAP_TEST); // the benchmark shocks the price through it
        PoolSetup.addFullRange(liq, k);
        vm.stopBroadcast();

        string memory pool = PoolSetup.writePool(vm, "leadPool", k);
        vm.serializeUint("root", "chainId", block.chainid);
        vm.serializeAddress("root", "poolManager", address(pm));
        vm.serializeAddress("root", "swapTest", Addresses.BASE_SWAP_TEST);
        vm.serializeAddress("root", "tETH", address(t.eth));
        vm.serializeAddress("root", "tUSD", address(t.usd));
        vm.serializeString("root", "token0Symbol", PoolSetup.token0Symbol(t));
        vm.serializeAddress("root", "deployer", me);
        string memory json = vm.serializeString("root", "leadPool", pool);
        vm.writeJson(json, string.concat(out, "/lead.json"));

        console2.log("lead pool initialised on chain", block.chainid);
        console2.logBytes32(keccak256(abi.encode(k)));
    }
}
