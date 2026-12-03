// The replay model from docs/EVALUATION-PLAN.md. Pure functions, no network.
//
// The rules marked "mirrors" are line-by-line copies of the Solidity, with the same integer rounding.
// Amounts and prices in USD use floating point, because they are only reported, never decided on.

export type Lead = { t: number; block: number; sqrtP: bigint };
/** `a0` and `a1` are from the trader's side: positive = received, negative = paid (fee included). */
export type Guarded = { t: number; sqrtP: bigint; a0: bigint; a1: bigint };

export type Settings = {
  baseFee: bigint; maxFee: bigint; captureBps: bigint; minGapBps: bigint; maxTrustedGapBps: bigint; refTtl: number;
  triggerGapBps: bigint; resendDeltaBps: bigint; refreshSeconds: number;
};
const COMMON = { baseFee: 500n, maxFee: 50_000n, captureBps: 6000n, maxTrustedGapBps: 1000n, refTtl: 60, refreshSeconds: 20 };
/** Thresholds scaled to a 5 bps pool. */
export const PRIMARY: Settings = { ...COMMON, triggerGapBps: 5n, minGapBps: 2n, resendDeltaBps: 2n };
/** Thresholds exactly as deployed for our 30 bps testnet pool. */
export const SECONDARY: Settings = { ...COMMON, triggerGapBps: 30n, minGapBps: 10n, resendDeltaBps: 10n };

/** The testnet deployment, unchanged, for a pool that also charges 30 bps (docs/EVALUATION-PLAN-2.md). */
export const DEPLOYED: Settings = { ...SECONDARY, baseFee: 3000n };

const ONE = 10n ** 18n;
const MAX_RATIO = 100n * ONE;

/** Mirrors FeeMath.gapBps. */
export function gapBps(a: bigint, b: bigint): bigint {
  if (a === 0n || b === 0n) return 0n;
  let r = (a * ONE) / b;
  if (r > MAX_RATIO) r = MAX_RATIO;
  const ratio = (r * r) / ONE;
  return ((ratio > ONE ? ratio - ONE : ONE - ratio) * 10_000n) / ONE;
}

/** Mirrors FeeMath.toxicFee (pips). */
export function toxicFee(gap: bigint, baseFee: bigint, captureBps: bigint, maxFee: bigint): bigint {
  const pips = gap * 100n;
  if (pips <= baseFee) return baseFee;
  const fee = baseFee + ((pips - baseFee) * captureBps) / 10_000n;
  return fee > maxFee ? maxFee : fee;
}

const words = (data: string): bigint[] => (data.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt("0x" + w));
/** Uniswap v4 PoolManager Swap: amount0, amount1, sqrtPriceX96, liquidity, tick, fee. */
export function decodeV4(data: string) {
  const w = words(data);
  return { a0: BigInt.asIntN(128, w[0]), a1: BigInt.asIntN(128, w[1]), sqrtP: w[2], fee: w[5] };
}
/** Uniswap v3 Swap: amount0, amount1, sqrtPriceX96, liquidity, tick. Only the price is used. */
export const decodeV3 = (data: string): bigint => words(data)[2];

/** USD per ETH in a pool with token0 = ETH (18 decimals) and token1 = USDC (6 decimals). */
export const usd = (sqrtP: bigint): number => (Number(sqrtP) / 2 ** 96) ** 2 * 1e12;

/** The decision rule of FeeReflexReactive. Mirrors `_maybePush`. */
class Reactive {
  lead = 0n;
  leadAt = 0; // ms, when the lead price was made on Base
  guarded = 0n;
  sentRef = 0n;
  sentAt = 0;
  private s: Settings;
  constructor(s: Settings) { this.s = s; }

  /** Returns the reference to push, or null. `now` is in whole seconds, like block.timestamp. */
  decide(now: number): bigint | null {
    const s = this.s;
    const have = this.sentRef !== 0n;
    const alive = have && now < this.sentAt + s.refTtl;
    const fresh = have && now < this.sentAt + s.refreshSeconds;
    const drifted = alive && gapBps(this.lead, this.sentRef) >= s.resendDeltaBps;
    const open = !fresh && (this.guarded === 0n || gapBps(this.lead, this.guarded) >= s.triggerGapBps);
    if (!drifted && !open) return null;
    this.sentRef = this.lead;
    this.sentAt = now;
    return this.lead;
  }
}

/** The fee a swap would pay. Mirrors FeeReflexHook.quoteFee. */
function quoteFee(s: Settings, ref: { p: bigint; setAt: number } | null, now: number, current: bigint, buysEth: boolean): bigint {
  if (!ref || now > ref.setAt + s.refTtl) return s.baseFee;
  const gap = gapBps(ref.p, current);
  if (gap < s.minGapBps || gap > s.maxTrustedGapBps) return s.baseFee;
  const toward = buysEth ? ref.p > current : ref.p < current;
  return toward ? toxicFee(gap, s.baseFee, s.captureBps, s.maxFee) : s.baseFee;
}

export type Trade = {
  t: number; volume: number; stale: boolean;
  /** ms since the gap opened; 0 when the trade is not a stale-price trade. */
  delay: number; cause: "lead" | "guarded" | "none";
  loss: number; extraFee: number; saving: number;
  /** Taken from the held share after the swap, and the saving with that included. */
  lateFee: number; savingWithHold: number;
};
/** Share of each swap kept back, and for how long. See docs/EVALUATION-PLAN-3.md. */
export type Hold = { bps: bigint; windowMs: number };
type Open = { t: number; cause: "lead" | "guarded" } | null;

/**
 * Replays both pools in time order. `lead` and `guarded` must be sorted. A Base swap with the same
 * time as a Unichain block is taken as visible to it. Only events from `windowStart` are reported.
 */
export function replay(lead: Lead[], guarded: Guarded[], s: Settings, latencyMs: number, windowStart: number, hold?: Hold) {
  const reactive = new Reactive(s);
  const poolFee = Number(s.baseFee) / 1e6; // the real pool charges the base fee
  const inFlight: { at: number; madeAt: number; p: bigint }[] = []; // in order, because the latency is constant
  let next = 0;
  let ref: { p: bigint; setAt: number } | null = null;
  let pushes = 0;
  let up: Open = null; // Base price above ours by more than the pool fee: buying ETH here is arbitrage
  let down: Open = null;
  const trades: Trade[] = [];
  const swaps: { before: bigint; buysEth: boolean; fee: bigint; paid: number }[] = []; // same order as trades

  const push = (t: number) => {
    const p = reactive.decide(Math.floor(t / 1000));
    if (p === null) return;
    inFlight.push({ at: t + latencyMs, madeAt: reactive.leadAt, p });
    if (t >= windowStart) pushes++;
  };
  const updateGap = (t: number, cause: "lead" | "guarded") => {
    if (!reactive.lead || !reactive.guarded) return;
    const gap = (Number(reactive.lead) / Number(reactive.guarded)) ** 2 - 1;
    up = gap > poolFee ? (up ?? { t, cause }) : null;
    down = gap < -poolFee ? (down ?? { t, cause }) : null;
  };

  let i = 0;
  for (const g of guarded) {
    for (; i < lead.length && lead[i].t <= g.t; i++) {
      reactive.lead = lead[i].sqrtP;
      reactive.leadAt = lead[i].t;
      updateGap(lead[i].t, "lead");
      push(lead[i].t);
    }
    for (; next < inFlight.length && inFlight[next].at <= g.t; next++) {
      ref = { p: inFlight[next].p, setAt: Math.floor(inFlight[next].at / 1000) };
    }
    if (reactive.lead && reactive.guarded && g.t >= windowStart) {
      const price = usd(reactive.lead);
      const eth = Number(g.a0) / 1e18;
      const usdc = Number(g.a1) / 1e6;
      const buysEth = eth > 0;
      const open: Open = buysEth ? up : down;
      const loss = open ? Math.max(0, eth * price + usdc) : 0;
      const fee = quoteFee(s, ref, Math.floor(g.t / 1000), reactive.guarded, buysEth);
      const paid = buysEth ? -usdc : -eth * price;
      const extraFee = (Number(fee - s.baseFee) / 1e6) * paid;
      trades.push({
        t: g.t, volume: Math.abs(usdc), stale: open !== null,
        delay: open ? g.t - open.t : 0, cause: open ? open.cause : "none",
        loss, extraFee, saving: Math.min(extraFee, loss), lateFee: 0, savingWithHold: Math.min(extraFee, loss),
      });
      swaps.push({ before: reactive.guarded, buysEth, fee, paid });
    }
    reactive.guarded = g.sqrtP;
    updateGap(g.t, "guarded");
    if (reactive.lead) push(g.t);
  }
  for (; i < lead.length; i++) {
    reactive.lead = lead[i].sqrtP;
    reactive.leadAt = lead[i].t;
    push(lead[i].t);
  }
  if (hold) settleLate(trades, swaps, inFlight, s, hold);
  return { trades, pushes };
}

/**
 * Each swap leaves a share behind. While it is held, warnings keep landing. The newest price made on Base no later
 * than the swap is the price the swap should have paid for. If that asks for a higher fee, the difference is taken
 * from the held share. Everything else is refunded.
 */
function settleLate(trades: Trade[], swaps: { before: bigint; buysEth: boolean; fee: bigint; paid: number }[], warnings: { at: number; madeAt: number; p: bigint }[], s: Settings, hold: Hold) {
  let from = 0;
  trades.forEach((x, i) => {
    while (from < warnings.length && warnings[from].at <= x.t) from++;
    const w = swaps[i];
    let price: bigint | null = null;
    for (let j = from; j < warnings.length && warnings[j].at <= x.t + hold.windowMs && warnings[j].madeAt <= x.t; j++) price = warnings[j].p;
    if (price === null) return;
    const due = quoteFee(s, { p: price, setAt: 0 }, 0, w.before, w.buysEth);
    if (due <= w.fee) return;
    x.lateFee = Math.min((Number(due - w.fee) / 1e6) * w.paid, (Number(hold.bps) / 1e4) * w.paid);
    x.savingWithHold = Math.min(x.extraFee + x.lateFee, x.loss);
  });
}

/** Small seeded generator (mulberry32), so that every run gives the same interval. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), a | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** sum(num) / sum(den) with a 95% interval from resampling whole blocks (hours). */
export function bootstrapShare(blocks: { num: number; den: number }[], resamples: number, seed: number) {
  const share = (pick: (i: number) => { num: number; den: number }) => {
    let num = 0, den = 0;
    for (let i = 0; i < blocks.length; i++) { const b = pick(i); num += b.num; den += b.den; }
    return den === 0 ? 0 : num / den;
  };
  const random = rng(seed);
  const out = Array.from({ length: resamples }, () => share(() => blocks[Math.floor(random() * blocks.length)])).sort((a, b) => a - b);
  return { estimate: share((i) => blocks[i]), lo: out[Math.floor(0.025 * resamples)], hi: out[Math.ceil(0.975 * resamples) - 1] };
}
