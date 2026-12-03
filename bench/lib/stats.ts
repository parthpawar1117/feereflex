// Intervals for small samples. They are exact or distribution-free: with 14 loops we can't assume
// that the values follow a normal curve.

/** P(X <= k) for X ~ Binomial(n, p). */
function binomialCdf(k: number, n: number, p: number): number {
  let sum = 0;
  let choose = 1;
  for (let i = 0; i <= k; i++) {
    sum += choose * p ** i * (1 - p) ** (n - i);
    choose = (choose * (n - i)) / (i + 1);
  }
  return sum;
}

/** Solves f(p) = 0 on [0, 1] for an increasing f. */
function solve(f: (p: number) => number): number {
  let lo = 0, hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Exact (Clopper-Pearson) 95% interval for `k` successes in `n` trials. */
export function proportionInterval(k: number, n: number) {
  return {
    estimate: k / n,
    lo: k === 0 ? 0 : solve((p) => 1 - binomialCdf(k - 1, n, p) - 0.025),
    hi: k === n ? 1 : solve((p) => 0.025 - binomialCdf(k, n, p)),
  };
}

/** The narrowest pair of ordered values that contains the true median at least 95% of the time. */
export function medianInterval(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  let k = 0; // drop k values from each end
  while (2 * binomialCdf(k, n, 0.5) <= 0.05) k++;
  if (k === 0) throw new Error(`${n} values are too few for a 95% interval`);
  return { lo: s[k - 1], hi: s[n - k], coverage: 1 - 2 * binomialCdf(k - 1, n, 0.5) };
}
