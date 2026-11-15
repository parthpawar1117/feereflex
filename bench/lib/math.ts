// Price math on bigints, mirroring src/libraries/FeeMath.sol so off-chain numbers match on-chain ones.

export const Q96 = 1n << 96n;
export const Q192 = 1n << 192n;
export const E18 = 10n ** 18n;

export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new Error("negative");
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/** sqrt(1/p) in Q96 (pool lists tokens in the opposite order). */
export const invertSqrt = (s: bigint) => Q192 / s;

/** token1 per token0, 1e18 fixed point. */
export const priceE18 = (s: bigint) => (s * s * E18) >> 192n;

/** Multiply a PRICE by (1 + bps/1e4) by scaling its sqrt by sqrt(1 + bps/1e4). bps may be negative. */
export function movePriceBps(s: bigint, bps: number): bigint {
  const factorE36 = (E18 + BigInt(Math.round(bps)) * 10n ** 14n) * E18;
  return (s * isqrt(factorE36)) / E18;
}

/** |priceA/priceB - 1| in bps, same as FeeMath.gapBps. */
export function gapBps(a: bigint, b: bigint): number {
  if (a === 0n || b === 0n) return 0;
  const r = (a * E18) / b;
  const ratio = (r * r) / E18;
  const diff = ratio > E18 ? ratio - E18 : E18 - ratio;
  return Number((diff * 10_000n) / E18);
}

/**
 * Where a rational arbitrageur stops when the true price is `ref` and the pool charges `feePips`:
 * buying token0 (price up)  -> stop at ref / sqrt(1+fee)
 * selling token0 (price down) -> stop at ref * sqrt(1+fee)
 */
export function arbPlan(ref: bigint, current: bigint, feePips: number) {
  const zeroForOne = ref < current;
  const s = isqrt((1_000_000n + BigInt(feePips)) * 10n ** 12n); // sqrt(1+fee) * 1e9
  const limit = zeroForOne ? (ref * s) / 10n ** 9n : (ref * 10n ** 9n) / s;
  const profitable = zeroForOne ? limit < current : limit > current;
  return { zeroForOne, limit, profitable };
}

/** Arbitrageur P&L from a swap's token deltas (swapper's perspective), valued at the true price, in token1 wei. */
export function profitAtRef(amount0: bigint, amount1: bigint, ref: bigint): bigint {
  return (amount0 * priceE18(ref)) / E18 + amount1;
}

export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx];
}
