import assert from "node:assert/strict";
import { test } from "node:test";
import { breakEven, weeklyCost, type CostInput } from "./cost.ts";

const input: CostInput = {
  baseSwaps: 1000, poolSwaps: 500, warnings: 100,
  quietGas: 90_000, warningGas: 110_000, reactGwei: 100, reactUsd: 0.002,
  callbackGas: 150_000, callbackGwei: 0.002, callbackMarkup: 1.5, l1FeeWei: 1e11, ethUsd: 2000,
};

test("every event is a paid reaction, and each warning also comes back as a confirmation", () => {
  // 1,400 quiet swaps and 100 confirmations at 90,000 gas, and 100 warnings at 110,000 gas, all at 100 gwei
  const react = (1500 * 90_000 + 100 * 110_000) * 100e-9;
  assert.ok(Math.abs(weeklyCost(input).reactionsUsd - react * 0.002) < 1e-9);
});

test("a callback costs its gas with Reactive's markup, plus the fee for Ethereum", () => {
  const eth = 150_000 * 0.002e-9 * 1.5 + 1e11 / 1e18;
  assert.ok(Math.abs(weeklyCost(input).callbacksUsd - 100 * eth * 2000) < 1e-9);
});

test("the total is the sum of both parts", () => {
  const c = weeklyCost(input);
  assert.equal(c.totalUsd, c.reactionsUsd + c.callbacksUsd);
});

test("break-even is the pool size, compared with the measured one, at which the recovered loss pays the cost", () => {
  assert.equal(breakEven(10, 200, 0.5), 0.1); // recovers $100 a week, costs $10: a pool a tenth as deep is enough
  assert.equal(breakEven(300, 200, 0.5), 3);
});

test("break-even refuses a design that recovers nothing", () => {
  assert.throws(() => breakEven(10, 200, 0));
  assert.throws(() => breakEven(10, 0, 0.5));
});
