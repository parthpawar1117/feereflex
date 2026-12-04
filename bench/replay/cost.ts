// EXTRA ANALYSIS, not part of docs/EVALUATION-PLAN-3.md: do the warnings pay for themselves, and from what pool size?
//   node replay/cost.ts --week=2026-11-19        (from bench/)
// Writes results/late-settlement/cost.json. Gas per step comes from our live loops on testnet, prices from the mainnets.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { breakEven, weeklyCost, type CostInput } from "../lib/cost.ts";
import { END, load, quantile, share, START, sum, toGuarded, toLead } from "./data.ts";
import { PRIMARY, replay, usd } from "./model.ts";

const RPC = {
  unichain: "https://mainnet.unichain.org", unichainSepolia: "https://sepolia.unichain.org",
  reactive: "https://mainnet-rpc.rnk.dev", lasna: "https://lasna-rpc.rnk.dev",
};
const HOOK = "0xFFB7f19b5cC66fF8DcE89451C285C6Efe4F220C4";
const REACTIVE = "88aa0e9f2ddd698b0361f1d98d250285ab8167aa";
const L1_ORACLE = "0x420000000000000000000000000000000000000F";
const TIP_GWEI = 0.001; // the usual tip on Unichain, which its base fee doesn't include
const CALLBACK_BYTES = 700; // ours has about 600

async function rpc(url: string, method: string, params: unknown[]): Promise<any> {
  for (let left = 5; ; left--) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
      const j = await r.json();
      if (j.error || j.result == null) throw new Error(`${method}: ${j.error?.message ?? "no result"}`);
      return j.result;
    } catch (e) {
      if (left === 0) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
const hex = (n: number) => `0x${n.toString(16)}`;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
async function inBatches<T, R>(xs: T[], size: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < xs.length; i += size) out.push(...(await Promise.all(xs.slice(i, i + size).map(f))));
  return out;
}

// 1. The week: what the LPs lost, what the hold gets back, and how many warnings that takes. The planned run, because
//    it is the stricter one: with Unichain's clock corrected, the loss opened by Base moves is larger.
const lead = toLead(load("base", 2000));
const guarded = toGuarded(load("unichain", 1000));
const inWeek = <T extends { t: number }>(xs: T[]) => xs.filter((x) => x.t >= START && x.t < END);
const run = replay(lead, guarded, PRIMARY, 2000, START, { bps: 10n, windowMs: 6000 });
const trades = inWeek(run.trades);
const fromBase = (x: (typeof trades)[number]) => (x.cause === "lead" ? x.loss : 0);
const lossUsd = sum(trades, fromBase);
const recovered = share(trades, (x) => (x.cause === "lead" ? x.savingWithHold : 0), fromBase);

// 2. Our live loops: what the hook paid for each callback, and the gas of each reaction.
const dir = join(import.meta.dirname, "..", "..", "results", "late-settlement");
const warnings = readdirSync(dir).filter((f) => f.startsWith("live-")).flatMap((f) => JSON.parse(readFileSync(join(dir, f), "utf8")).runs).filter((r: any) => r.warning);
const callbacks = await inBatches(warnings, 3, async ({ warning }: any) => {
  const block = Number(warning.block);
  const [before, after, receipt] = await Promise.all([
    rpc(RPC.unichainSepolia, "eth_getBalance", [HOOK, hex(block - 1)]), rpc(RPC.unichainSepolia, "eth_getBalance", [HOOK, hex(block)]),
    rpc(RPC.unichainSepolia, "eth_getTransactionReceipt", [warning.tx]),
  ]);
  const gas = Number(receipt.gasUsed);
  return { gas, markup: Number(BigInt(before) - BigInt(after)) / (gas * Number(receipt.effectiveGasPrice)) };
});
const swapGas = quantile(warnings.filter((r: any) => r.bot && r.control).map((r: any) => Number(r.bot.gasUsed) - Number(r.control.gasUsed)), 0.5);
const reactions: { gas: number; warned: boolean }[] = [];
await inBatches([...Array(80).keys()].map((i) => 9_878_820 + i), 8, async (n) => {
  for (const tx of (await rpc(RPC.lasna, "eth_getBlockByNumber", [hex(n), true])).transactions) {
    if (!tx.input.toLowerCase().includes(REACTIVE)) continue;
    const r = await rpc(RPC.lasna, "eth_getTransactionReceipt", [tx.hash]);
    reactions.push({ gas: Number(r.gasUsed), warned: r.logs.length > 1 });
  }
});

// 3. Prices: Unichain's gas in every hour of the week, Reactive's gas now, and both tokens.
const latest = await rpc(RPC.unichain, "eth_getBlockByNumber", ["latest", false]);
const hours = await inBatches([...Array(168).keys()], 8, async (h) => {
  const block = Number(latest.number) - (Number(latest.timestamp) - START / 1000 - h * 3600 - 1800); // one block a second
  const [b, l1] = await Promise.all([
    rpc(RPC.unichain, "eth_getBlockByNumber", [hex(block), false]),
    rpc(RPC.unichain, "eth_call", [{ to: L1_ORACLE, data: `0xf1c7a58b${CALLBACK_BYTES.toString(16).padStart(64, "0")}` }, hex(block)]), // getL1FeeUpperBound
  ]);
  const at = Number(b.timestamp) * 1000;
  if (at < START || at >= END) throw new Error("that block is outside the week");
  return { gwei: Number(b.baseFeePerGas) / 1e9 + TIP_GWEI, l1FeeWei: Number(l1) };
});
const react = await (await fetch("https://api.coingecko.com/api/v3/coins/reactive-network/market_chart?vs_currency=usd&days=90&interval=daily")).json();
const reactPrices: [number, number][] = react.prices;

const input: CostInput = {
  baseSwaps: inWeek(lead).length, poolSwaps: inWeek(guarded).length, warnings: run.pushes,
  quietGas: Math.max(...reactions.filter((r) => !r.warned).map((r) => r.gas)),
  warningGas: Math.max(...reactions.filter((r) => r.warned).map((r) => r.gas)),
  reactGwei: Number(await rpc(RPC.reactive, "eth_gasPrice", [])) / 1e9,
  reactUsd: mean(reactPrices.filter(([t]) => t >= START && t < END).map((p) => p[1])),
  callbackGas: Math.max(...callbacks.map((c) => c.gas)),
  callbackGwei: mean(hours.map((h) => h.gwei)),
  callbackMarkup: quantile(callbacks.map((c) => c.markup), 0.5),
  l1FeeWei: mean(hours.map((h) => h.l1FeeWei)),
  ethUsd: quantile(inWeek(guarded).map((g) => usd(g.sqrtP)), 0.5),
};
const cases = {
  thatWeek: input,
  reactAt90DayHigh: { ...input, reactUsd: Math.max(...reactPrices.map((p) => p[1])) },
  allCostsFiveTimes: { ...input, reactUsd: input.reactUsd * 5, callbackGwei: input.callbackGwei * 5, l1FeeWei: input.l1FeeWei * 5 },
};
const summary = {
  note: "Extra analysis on the test week of plan 3, 0.05% pool, as planned. Gas from our testnet loops, prices from the mainnets. Reactive's markup on mainnet is assumed to be the one we paid on testnet.",
  measuredAt: new Date().toISOString(), loops: callbacks.length, reactions: reactions.length,
  week: { lossUsd, recovered, recoveredUsd: lossUsd * recovered.estimate, warningsPerDay: run.pushes / 7 },
  input,
  // Paid by the traders, not by whoever funds the warnings: our swap compared with the plain pool's.
  traders: { extraGasPerSwap: swapGas, extraUsdInWeek: input.poolSwaps * swapGas * input.callbackGwei * 1e-9 * input.ethUsd },
  cases: Object.fromEntries(Object.entries(cases).map(([k, c]) => {
    const cost = weeklyCost(c);
    return [k, { ...cost, usdPerWarning: cost.totalUsd / c.warnings, lossNeededUsd: cost.totalUsd / recovered.estimate, breakEvenPoolSize: breakEven(cost.totalUsd, lossUsd, recovered.estimate) }];
  })),
};
writeFileSync(join(dir, "cost.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 1));
