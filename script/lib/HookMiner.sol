// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Hooks} from "v4-core/src/libraries/Hooks.sol";

/// @title HookMiner
/// @notice Finds a CREATE2 salt that puts a hook at an address whose low 14 bits equal its
///         permission flags. Uniswap v4 reads a hook's permissions from its ADDRESS, not from code.
/// @dev CREATE2 address = last 20 bytes of keccak256(0xff ++ deployer ++ salt ++ keccak256(initCode)).
///      We can't choose the address directly, so we try salts until the low bits come out right.
///      FeeReflex needs 2 specific bits set and 12 clear: 14 bits must match exactly, so on average
///      2^14 = 16,384 tries.
library HookMiner {
    uint160 internal constant FLAG_MASK = Hooks.ALL_HOOK_MASK; // lowest 14 bits
    uint256 internal constant MAX_LOOP = 500_000;

    error SaltNotFound();

    /// @param deployer     the address that will execute CREATE2. In a Foundry script that is the
    ///                     deterministic deployer (forge-std CREATE2_FACTORY), not your wallet.
    /// @param flags        e.g. Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG
    /// @param creationCode type(MyHook).creationCode
    /// @param args         abi.encode(constructor args), they are part of the init code hash
    function find(address deployer, uint160 flags, bytes memory creationCode, bytes memory args)
        internal
        view
        returns (address hookAddress, bytes32 salt)
    {
        flags = flags & FLAG_MASK;
        bytes32 initCodeHash = keccak256(abi.encodePacked(creationCode, args));
        for (uint256 i; i < MAX_LOOP; i++) {
            hookAddress = computeAddress(deployer, bytes32(i), initCodeHash);
            // Must match exactly (no extra permission bits) and must not already be deployed.
            if (uint160(hookAddress) & FLAG_MASK == flags && hookAddress.code.length == 0) {
                return (hookAddress, bytes32(i));
            }
        }
        revert SaltNotFound();
    }

    function computeAddress(address deployer, bytes32 salt, bytes32 initCodeHash) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), deployer, salt, initCodeHash)))));
    }
}
