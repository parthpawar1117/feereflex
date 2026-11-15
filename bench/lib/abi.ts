import { parseAbi } from "viem";

// PoolKey / SwapParams / TestSettings as tuples; BalanceDelta is an int256 under the hood.
export const poolSwapTestAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct SwapParams { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }",
  "struct TestSettings { bool takeClaims; bool settleUsingBurn; }",
  "function swap(PoolKey key, SwapParams params, TestSettings testSettings, bytes hookData) payable returns (int256)",
]);

export const stateViewAbi = parseAbi([
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
  "function getLiquidity(bytes32 poolId) view returns (uint128)",
]);

export const poolManagerAbi = parseAbi([
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
]);

export const hookAbi = parseAbi([
  "function quoteFee(bytes32 id, bool zeroForOne) view returns (uint24 fee, bool toxic, uint256 gap)",
  "function refs(bytes32 id) view returns (uint160 sqrtPriceX96, uint48 setAt, uint48 originBlock)",
  "function reactive() view returns (address)",
  "function owner() view returns (address)",
  "function callbackProxy() view returns (address)",
  "function config() view returns (uint24 baseFee, uint24 maxFee, uint16 captureBps, uint16 minGapBps, uint16 maxTrustedGapBps, uint32 refTtl)",
  "function setReference(address rvmId, bytes32 id, uint160 refSqrtPriceX96, uint256 originBlock, uint256 reactTimestamp)",
  "event ReferenceSet(bytes32 indexed id, uint160 refSqrtPriceX96, uint256 originBlock, uint256 reactTimestamp, uint256 setAt)",
  "event FeeApplied(bytes32 indexed id, bool zeroForOne, bool toxic, uint24 fee, uint256 gapBps)",
]);

export const reactiveAbi = parseAbi([
  "struct LogRecord { uint256 chainId; address contractAddress; uint256 topic0; uint256 topic1; uint256 topic2; uint256 topic3; bytes data; uint256 blockNumber; uint256 opCode; uint256 blockHash; uint256 txHash; uint256 logIndex; }",
  "function react(LogRecord log_)",
  "function leadSqrtPriceX96() view returns (uint160)",
  "function guardedSqrtPriceX96() view returns (uint160)",
  "function lastSentRef() view returns (uint160)",
  "function callbacksSent() view returns (uint48)",
  "function leadInverted() view returns (bool)",
  "function hook() view returns (address)",
  "event ReferencePushed(uint160 refSqrtPriceX96, uint256 gapBps, uint256 originBlock, uint256 reason)",
]);

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function symbol() view returns (string)",
]);
