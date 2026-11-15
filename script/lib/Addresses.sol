// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Every external address FeeReflex depends on, in one place.
/// Sources (verified on-chain with `cast codesize` before use):
///   Uniswap v4: https://developers.uniswap.org/docs/protocols/v4/deployments
///   Reactive:   https://dev.reactive.network/origins-and-destinations
library Addresses {
    uint256 internal constant BASE_SEPOLIA = 84532;
    uint256 internal constant UNICHAIN_SEPOLIA = 1301;
    uint256 internal constant LASNA = 5318007;

    // ---- Base Sepolia (lead pool lives here)
    address internal constant BASE_POOL_MANAGER = 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408;
    address internal constant BASE_SWAP_TEST = 0x8B5bcC363ddE2614281aD875bad385E0A785D3B9;
    address internal constant BASE_MODIFY_LIQUIDITY_TEST = 0x37429cD17Cb1454C34E7F50b09725202Fd533039;

    // ---- Unichain Sepolia (guarded pool + hook live here)
    address internal constant UNI_POOL_MANAGER = 0x00B036B58a818B1BC34d502D3fE730Db729e62AC;
    address internal constant UNI_SWAP_TEST = 0x9140a78c1A137c7fF1c151EC8231272aF78a99A4;
    address internal constant UNI_MODIFY_LIQUIDITY_TEST = 0x5fa728C0A5cfd51BEe4B060773f50554c0C8A7AB;
    address internal constant UNI_CALLBACK_PROXY = 0x775c9B990ADe401060B78D0e98684eEf8d2466C1;

    // ---- Pool parameters shared by every pool we create
    uint24 internal constant STATIC_FEE = 3000; // 0.30%
    int24 internal constant TICK_SPACING = 60;
    uint256 internal constant INITIAL_PRICE = 3000; // tUSD per tETH
}
