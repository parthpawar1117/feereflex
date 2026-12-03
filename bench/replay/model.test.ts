// Run from bench/:  node --test replay/model.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { bootstrapShare, decodeV3, decodeV4, DEPLOYED, gapBps, PRIMARY, replay, toxicFee, type Lead, type Guarded } from "./model.ts";

/** sqrtPriceX96 of a WETH/USDC pool (18 and 6 decimals) at a USD price. */
const sq = (usd: number): bigint => BigInt(Math.round(Math.sqrt(usd / 1e12) * 2 ** 48)) << 48n;
const lead = (t: number, usd: number): Lead => ({ t, block: t / 200, sqrtP: sq(usd) });
/** A trade that buys `eth` (negative sells) for `usd` in total and leaves the pool at `after`. */
const trade = (t: number, after: number, eth: number, usd: number): Guarded => ({
  t, sqrtP: sq(after), a0: BigInt(Math.round(eth * 1e9)) * 10n ** 9n, a1: BigInt(Math.round(-usd * 1e6)),
});
const near = (a: number, b: number, tol: number) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test("toxicFee reproduces fees the deployed hook charged on-chain", () => {
  // Loops 0, 1 and 2 of results/SUMMARY-live-corrected-final.md (base 0.30%, capture 60%, cap 5%).
  assert.equal(toxicFee(148n, 3000n, 6000n, 50_000n), 10_080n);
  assert.equal(toxicFee(166n, 3000n, 6000n, 50_000n), 11_160n);
  assert.equal(toxicFee(173n, 3000n, 6000n, 50_000n), 11_580n);
});

test("toxicFee never goes below the base fee or above the cap", () => {
  assert.equal(toxicFee(30n, 3000n, 6000n, 50_000n), 3000n);
  assert.equal(toxicFee(5000n, 3000n, 6000n, 50_000n), 50_000n);
});

test("gapBps rounds down like the Solidity library", () => {
  const one = 1n << 96n;
  assert.equal(gapBps(one, one), 0n);
  assert.equal(gapBps(one * 2n, one), 30_000n); // price ratio 4
  assert.equal(gapBps(one, one * 2n), 7500n); // price ratio 1/4
  assert.equal(gapBps(0n, one), 0n);
});

const word = (v: bigint) => BigInt.asUintN(256, v).toString(16).padStart(64, "0");
test("decoders read signed amounts and prices", () => {
  const d = "0x" + [-5n, 7n, 99n, 1n, -3n, 500n].map(word).join("");
  assert.deepEqual(decodeV4(d), { a0: -5n, a1: 7n, sqrtP: 99n, fee: 500n });
  assert.equal(decodeV3("0x" + [5n, -7n, 99n, 1n, -3n].map(word).join("")), 99n);
});

test("measures the delay and the loss of a stale-price trade", () => {
  // Base jumps 1% at t=10 s. At t=13 s someone buys 1 ETH at an average of $3,010 on Unichain.
  const r = replay([lead(0, 3000), lead(10_000, 3030)], [trade(1000, 3000, 0.001, 3), trade(13_000, 3029, 1, 3010)], PRIMARY, 2000, 0);
  const s = r.trades.filter((x) => x.stale);
  assert.equal(s.length, 1);
  assert.equal(s[0].delay, 3000);
  assert.equal(s[0].cause, "lead");
  near(s[0].loss, 20, 0.01);
});

test("a trade away from the Base price is not stale-price trading", () => {
  const r = replay([lead(0, 3000), lead(10_000, 3030)], [trade(1000, 3000, 0.001, 3), trade(13_000, 2995, -1, -2998)], PRIMARY, 2000, 0);
  assert.equal(r.trades.filter((x) => x.stale).length, 0);
  assert.equal(r.trades.at(-1)!.extraFee, 0);
});

test("a gap opened by a Unichain trade is labelled as such", () => {
  const r = replay([lead(0, 3000)], [trade(1000, 3000, 0.001, 3), trade(5000, 2970, -10, -29_800), trade(9000, 2999, 1, 2985)], PRIMARY, 2000, 0);
  const s = r.trades.filter((x) => x.stale);
  assert.equal(s.length, 1);
  assert.equal(s[0].cause, "guarded");
  assert.equal(s[0].delay, 4000);
});

test("an unprofitable trade counts as zero loss, not as a gain", () => {
  const r = replay([lead(0, 3000), lead(10_000, 3030)], [trade(1000, 3000, 0.001, 3), trade(13_000, 3029, 1, 3040)], PRIMARY, 2000, 0);
  assert.equal(r.trades.at(-1)!.stale, true);
  assert.equal(r.trades.at(-1)!.loss, 0);
  assert.equal(r.trades.at(-1)!.saving, 0);
});

test("FeeReflex charges a trade after the reference lands and not before", () => {
  const leads = [lead(0, 3000), lead(10_000, 3030)];
  const at = (t: number) => replay(leads, [trade(1000, 3000, 0.001, 3), trade(t, 3029, 1, 3010)], PRIMARY, 2000, 0).trades.at(-1)!;
  assert.equal(at(11_000).saving, 0); // 1 s after the move: the callback hasn't landed
  // 3 s after: gap just under or at 100 bps, so the extra fee is about 60% of 95 bps on $3,010
  near(at(13_000).saving, 3010 * 0.0057, 0.25);
});

test("the saving is limited to the trader's profit", () => {
  const r = replay([lead(0, 3000), lead(10_000, 3030)], [trade(1000, 3000, 0.001, 3), trade(13_000, 3029, 1, 3028)], PRIMARY, 2000, 0);
  near(r.trades.at(-1)!.loss, 2, 0.01);
  assert.equal(r.trades.at(-1)!.saving, r.trades.at(-1)!.loss);
});

test("a reference expires after its lifetime", () => {
  const r = replay([lead(0, 3000), lead(10_000, 3030)], [trade(1000, 3000, 0.001, 3), trade(80_000, 3029, 1, 3010)], PRIMARY, 2000, 0);
  assert.equal(r.trades.at(-1)!.extraFee, 0);
});

test("a burst of Base swaps at one price sends one reference", () => {
  const burst = Array.from({ length: 20 }, (_, i) => lead(10_000 + i * 200, 3030));
  const r = replay([lead(0, 3000), ...burst], [trade(1000, 3000, 0.001, 3)], PRIMARY, 2000, 5000);
  assert.equal(r.pushes, 1);
});

test("events before the window set prices but are not reported", () => {
  const r = replay([lead(0, 3000)], [trade(1000, 3000, 0.001, 3), trade(6000, 3000, 0.001, 3)], PRIMARY, 2000, 5000);
  assert.equal(r.trades.length, 1);
});

test("the bootstrap is repeatable and brackets the estimate", () => {
  const hours = Array.from({ length: 168 }, (_, i) => ({ num: i % 3, den: 4 }));
  const a = bootstrapShare(hours, 2000, 20261203);
  assert.deepEqual(a, bootstrapShare(hours, 2000, 20261203));
  near(a.estimate, 0.25, 1e-9);
  assert.ok(a.lo < 0.25 && a.hi > 0.25 && a.lo > 0.2 && a.hi < 0.3);
});

test("a gap only opens when it is larger than the fee of the pool being replayed", () => {
  // Base moves 0.2%: arbitrage in a 0.05% pool, but not in a 0.30% pool.
  const run = (s: typeof PRIMARY) => replay([lead(0, 3000), lead(10_000, 3006)], [trade(1000, 3000, 0.001, 3), trade(13_000, 3005, 1, 3002)], s, 2000, 0).trades.at(-1)!;
  assert.equal(run(PRIMARY).stale, true);
  assert.equal(run(DEPLOYED).stale, false);
});

test("the deployed settings reproduce the fee of a live loop", () => {
  // A 1.5% move: 30 bps base, gap 150 bps (or 149 after rounding), so about 72 bps extra.
  const r = replay([lead(0, 3000), lead(10_000, 3045)], [trade(1000, 3000, 0.001, 3), trade(13_000, 3030, 1, 3010)], DEPLOYED, 2000, 0).trades.at(-1)!;
  assert.equal(r.stale, true);
  near(r.extraFee, 3010 * 0.0072, 0.25);
});

// ---- late settlement: part of each swap is held back until the Base price arrives
const HOLD = { bps: 10n, windowMs: 10_000 };
const leads1pc = [lead(0, 3000), lead(10_000, 3030)];
const heldAt = (t: number, hold = HOLD, leads = leads1pc, latency = 2000) =>
  replay(leads, [trade(1000, 3000, 0.001, 3), trade(t, 3029, 1, 3010)], PRIMARY, latency, 0, hold).trades.at(-1)!;

test("a bot that beats the warning is charged from its hold when the warning lands", () => {
  const x = heldAt(11_000); // 1 s after the move; the warning lands at 12 s
  assert.equal(x.extraFee, 0); // nothing extra at the time of the swap
  near(x.lateFee, 3010 * 0.001, 0.001); // the rule asks for about 57 bps, the hold is 10
  assert.equal(x.savingWithHold, x.lateFee);
});

test("the late charge is never more than the skipped fee", () => {
  near(heldAt(11_000, { ...HOLD, bps: 500n }).lateFee, 3010 * 0.0057, 0.25);
});

test("a trade made before Base moved gets its whole hold back", () => {
  assert.equal(heldAt(9000).lateFee, 0); // the warning about the move at 10 s lands at 12 s
});

test("a trade away from the new price gets its whole hold back", () => {
  const x = replay(leads1pc, [trade(1000, 3000, 0.001, 3), trade(11_000, 2995, -1, -2998)], PRIMARY, 2000, 0, HOLD).trades.at(-1)!;
  assert.equal(x.lateFee, 0);
});

test("a warning that lands after the hold has ended charges nothing", () => {
  assert.equal(heldAt(11_000, HOLD, leads1pc, 12_000).lateFee, 0);
});

test("a trade that already paid the higher fee isn't charged twice", () => {
  const x = heldAt(13_000);
  assert.ok(x.extraFee > 0);
  assert.equal(x.lateFee, 0);
});

test("without a hold, nothing is settled late", () => {
  const x = replay(leads1pc, [trade(1000, 3000, 0.001, 3), trade(11_000, 3029, 1, 3010)], PRIMARY, 2000, 0).trades.at(-1)!;
  assert.equal(x.lateFee, 0);
  assert.equal(x.savingWithHold, x.saving);
});

test("when Base moves in steps, the newest price made before the swap decides", () => {
  // $3,003, then $3,030 half a second later, then the swap. Both warnings land after it.
  const steps = [lead(0, 3000), lead(10_000, 3003), lead(10_400, 3030)];
  near(heldAt(11_000, { ...HOLD, bps: 500n }, steps).lateFee, 3010 * 0.0057, 0.25);
});

test("a price made after the swap is never used against it", () => {
  const steps = [lead(0, 3000), lead(10_000, 3030), lead(11_200, 3090)];
  near(heldAt(11_000, { ...HOLD, bps: 500n }, steps).lateFee, 3010 * 0.0057, 0.25);
});
