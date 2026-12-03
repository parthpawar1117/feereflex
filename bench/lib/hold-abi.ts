import { parseAbi } from "viem";

export const holdHookAbi = parseAbi([
  "function quoteFee(bytes32 id, bool zeroForOne) view returns (uint24 fee, bool toxic, uint256 gap)",
  "function reactive() view returns (address)",
  "function holdPips() view returns (uint24)",
  "function holdSeconds() view returns (uint32)",
  "function leadTimeMs(uint256 originBlock) view returns (uint256)",
  "function counters(bytes32 id) view returns (uint48 nextHold, uint48 oldestHold, uint48 warnings)",
  "function lateFees(bytes32 id) view returns (uint128 amount0, uint128 amount1)",
  "function settle(bytes32 id, uint256 max) returns (uint256 settled)",
  "event ReferenceSet(bytes32 indexed id, uint160 refSqrtPriceX96, uint256 originBlock, uint256 reactTimestamp, uint256 setAt)",
  "event HoldOpened(bytes32 indexed id, uint256 indexed holdId, address indexed trader, address currency, uint256 amount)",
  "event HoldSettled(bytes32 indexed id, uint256 indexed holdId, address indexed trader, uint256 refund, uint256 lateFee)",
  "event LateFeesPaidToLPs(bytes32 indexed id, uint256 amount0, uint256 amount1)",
]);
