// What a week of warnings costs, and how deep a pool must be before they pay for themselves.
export type CostInput = {
  baseSwaps: number; poolSwaps: number; warnings: number; // events in the week
  quietGas: number; warningGas: number; reactGwei: number; reactUsd: number; // reactions on Reactive
  callbackGas: number; callbackGwei: number; callbackMarkup: number; l1FeeWei: number; ethUsd: number; // callbacks on Unichain
};

/** Every swap in both pools is a paid reaction, and each warning causes one more when the hook confirms it. */
export function weeklyCost(c: CostInput) {
  const triggers = c.warnings, confirmations = c.warnings;
  const quiet = c.baseSwaps + c.poolSwaps - triggers + confirmations;
  const gas = quiet * c.quietGas + c.warnings * c.warningGas;
  const reactionsUsd = gas * c.reactGwei * 1e-9 * c.reactUsd;
  const callbackEth = c.callbackGas * c.callbackGwei * 1e-9 * c.callbackMarkup + c.l1FeeWei / 1e18;
  const callbacksUsd = c.warnings * callbackEth * c.ethUsd;
  return { reactionsUsd, callbacksUsd, totalUsd: reactionsUsd + callbacksUsd };
}

/**
 * The loss grows with the liquidity of a pool, but the number of warnings depends only on how often the price moves.
 * Returns the liquidity at which both are equal, as a multiple of the pool we measured.
 */
export function breakEven(costUsd: number, lossUsd: number, recovered: number): number {
  if (!(lossUsd > 0 && recovered > 0)) throw new Error("nothing is recovered, so no pool size pays for this");
  return costUsd / (lossUsd * recovered);
}
