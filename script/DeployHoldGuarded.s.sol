// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolModifyLiquidityTest} from "v4-core/src/test/PoolModifyLiquidityTest.sol";
import {FeeReflexHoldHook} from "../src/FeeReflexHoldHook.sol";
import {Addresses} from "./lib/Addresses.sol";
import {PoolSetup} from "./lib/PoolSetup.sol";
import {HookMiner} from "./lib/HookMiner.sol";

/// @notice Step 2 of 4, on Unichain Sepolia: the hook and TWO pools with identical liquidity.
///   - guarded pool: dynamic fee + FeeReflexHoldHook
///   - control pool: plain 0.30%, no hook (what LPs get today)
/// The benchmark arbitrages both after every price shock, so the LP savings are measured live,
/// side by side, not just in a unit test.
///
///   forge script script/DeployHoldGuarded.s.sol --rpc-url unichain_sepolia --broadcast
contract DeployHoldGuarded is Script {
    uint160 internal constant HOOK_FLAGS = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
        | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;

    function hookConfig() internal pure returns (FeeReflexHoldHook.Config memory) {
        return FeeReflexHoldHook.Config({
            baseFee: 3000, // 0.30%, same as the control pool
            maxFee: 50_000, // 5% hard cap
            captureBps: 6000, // LPs keep 60% of the gap above the base band
            minGapBps: 10, // ignore < 0.10% noise
            maxTrustedGapBps: 1000, // distrust > 10% gaps (manipulated lead pool)
            refTtl: 60, // seconds
            holdPips: 1000, // keep 0.10% of each swap...
            holdSeconds: 6 // ...for 6 seconds (docs/EVALUATION-PLAN-3.md)
        });
    }

    /// Base Sepolia makes a block every 200 ms, and block n was made at 1782921868800 + 200 n ms.
    /// `node bench/status-hold.ts` checks this against the chain.
    /// Unichain blocks appear 1.1 to 1.3 s (mainnet) or 1.5 s (Sepolia) later after their own timestamp than Base blocks do
    /// (measured with bench/clock-lag.ts on 2026-12-04). We allow for 1 s of it.
    function leadClock() internal pure returns (FeeReflexHoldHook.LeadClock memory) {
        return FeeReflexHoldHook.LeadClock({anchorBlock: 0, anchorMs: 1_782_921_868_800, blockMs: 200, swapLagMs: 1000});
    }

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address me = vm.addr(pk);
        string memory out = vm.envOr("DEPLOYMENTS_DIR", string("deployments"));
        uint256 hookFunding = vm.envOr("HOOK_FUNDING_WEI", uint256(0.003 ether));
        require(block.chainid == Addresses.UNICHAIN_SEPOLIA || vm.envOr("ALLOW_ANY_CHAIN", false), "not Unichain");
        require(CREATE2_FACTORY.code.length > 0, "CREATE2 factory missing on this chain");

        IPoolManager pm = IPoolManager(Addresses.UNI_POOL_MANAGER);
        PoolModifyLiquidityTest liq = PoolModifyLiquidityTest(Addresses.UNI_MODIFY_LIQUIDITY_TEST);

        // Mine the salt BEFORE broadcasting (pure computation, costs nothing).
        bytes memory args = abi.encode(pm, Addresses.UNI_CALLBACK_PROXY, me, hookConfig(), leadClock());
        (address predicted, bytes32 salt) =
            HookMiner.find(CREATE2_FACTORY, HOOK_FLAGS, type(FeeReflexHoldHook).creationCode, args);
        console2.log("mined hook address", predicted);

        vm.startBroadcast(pk);
        // Call the deterministic deployer directly (calldata = salt ++ initCode, returns the
        // address). We don't rely on how a given Foundry version routes `new X{salt: s}`: the
        // rehearsal on a fork showed it can differ from what the miner assumed.
        (bool deployed, bytes memory ret) =
            CREATE2_FACTORY.call(abi.encodePacked(salt, type(FeeReflexHoldHook).creationCode, args));
        require(deployed && ret.length == 20, "CREATE2 deploy failed");
        FeeReflexHoldHook hook = FeeReflexHoldHook(payable(address(bytes20(ret))));
        require(address(hook) == predicted, "hook address mismatch");
        (bool ok,) = address(hook).call{value: hookFunding}(""); // pays Reactive for callbacks
        require(ok, "funding failed");

        PoolSetup.Tokens memory t = PoolSetup.deployTokens(me);
        PoolKey memory guarded = PoolSetup.key(t, LPFeeLibrary.DYNAMIC_FEE_FLAG, IHooks(address(hook)));
        PoolKey memory control = PoolSetup.key(t, Addresses.STATIC_FEE, IHooks(address(0)));
        uint160 p0 = PoolSetup.initialSqrtPrice(t);
        pm.initialize(guarded, p0);
        pm.initialize(control, p0);
        PoolSetup.approveAll(t, address(liq));
        PoolSetup.approveAll(t, Addresses.UNI_SWAP_TEST); // the benchmark's arbitrageur swaps through it
        PoolSetup.addFullRange(liq, guarded);
        PoolSetup.addFullRange(liq, control);
        vm.stopBroadcast();

        string memory g = PoolSetup.writePool(vm, "guardedPool", guarded);
        string memory c = PoolSetup.writePool(vm, "controlPool", control);
        vm.serializeUint("root", "chainId", block.chainid);
        vm.serializeAddress("root", "poolManager", address(pm));
        vm.serializeAddress("root", "swapTest", Addresses.UNI_SWAP_TEST);
        vm.serializeAddress("root", "callbackProxy", Addresses.UNI_CALLBACK_PROXY);
        vm.serializeAddress("root", "hook", address(hook));
        vm.serializeBytes32("root", "hookSalt", salt);
        vm.serializeUint("root", "refTtl", hookConfig().refTtl);
        vm.serializeUint("root", "holdPips", hookConfig().holdPips);
        vm.serializeUint("root", "holdSeconds", hookConfig().holdSeconds);
        vm.serializeAddress("root", "tETH", address(t.eth));
        vm.serializeAddress("root", "tUSD", address(t.usd));
        vm.serializeString("root", "token0Symbol", PoolSetup.token0Symbol(t));
        vm.serializeAddress("root", "deployer", me);
        vm.serializeString("root", "controlPool", c);
        string memory json = vm.serializeString("root", "guardedPool", g);
        vm.writeJson(json, string.concat(out, "/guarded.json"));
    }
}
