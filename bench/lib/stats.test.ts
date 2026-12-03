// Run from bench/:  node --test lib/stats.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { medianInterval, proportionInterval } from "./stats.ts";

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 5e-4, `${a} is not ${b}`);

test("exact interval for a proportion matches published Clopper-Pearson values", () => {
  const half = proportionInterval(5, 10);
  near(half.lo, 0.1871);
  near(half.hi, 0.8129);
});

test("a perfect or empty record still has an uncertain side", () => {
  const all = proportionInterval(14, 14);
  near(all.lo, 0.025 ** (1 / 14)); // closed form when every trial succeeds
  assert.equal(all.hi, 1);
  const none = proportionInterval(0, 6);
  assert.equal(none.lo, 0);
  near(none.hi, 1 - 0.025 ** (1 / 6));
});

test("median interval uses the 3rd and 12th of 14 ordered values", () => {
  const xs = [14, 1, 13, 2, 12, 3, 11, 4, 10, 5, 9, 6, 8, 7];
  const m = medianInterval(xs);
  assert.equal(m.lo, 3);
  assert.equal(m.hi, 12);
  near(m.coverage, 1 - (2 * (1 + 14 + 91)) / 2 ** 14);
});

test("median interval refuses samples too small for 95% coverage", () => {
  assert.throws(() => medianInterval([1, 2, 3, 4, 5]));
});
