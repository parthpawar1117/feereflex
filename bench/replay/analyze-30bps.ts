// Runs the second study, docs/EVALUATION-PLAN-2.md, on the files downloaded by fetch.ts.
//   node replay/analyze-30bps.ts        (from bench/)
// Writes results/mainnet-replay-30bps/summary.json.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { END, load, quantile, share, START, sum, toGuarded, toLead } from "./data.ts";
import { decodeV4, DEPLOYED, replay, type Trade } from "./model.ts";

const LATENCIES = [1000, 2000, 4000, 7000];
const MIN_LOSING_TRADES = 30; // fixed in the plan

const base = load("base", 2000);
const uni = load("unichain-30bps", 1000);
const lead = toLead(base);
const guarded = toGuarded(uni);

const run = (latency: number, shift = 0) => {
  const r = replay(lead, shift ? guarded.map((g) => ({ ...g, t: g.t + shift })) : guarded, DEPLOYED, latency, START);
  return { pushes: r.pushes, trades: r.trades.filter((x) => x.t < END) };
};
const loss = (x: Trade) => x.loss;
const fromBase = (x: Trade) => (x.cause === "lead" ? x.loss : 0);
const late = (trades: Trade[]) => share(trades, (x) => (x.delay > 2000 ? fromBase(x) : 0), fromBase);
const causes: Record<string, (x: Trade) => boolean> = {
  openedOnBase: (x) => x.cause === "lead",
  openedOnUnichainSameBlock: (x) => x.cause === "guarded" && x.delay === 0,
  openedOnUnichainLaterBlock: (x) => x.cause === "guarded" && x.delay > 0,
};

const all = run(2000).trades;
const losingFromBase = all.filter((x) => fromBase(x) > 0);
const delays = losingFromBase.map((x) => x.delay);

const summary = {
  plan: "docs/EVALUATION-PLAN-2.md",
  window: { start: new Date(START).toISOString(), end: new Date(END).toISOString() },
  data: {
    baseSwaps: lead.length, unichainSwaps: guarded.length, baseSha256: base.sha256, unichainSha256: uni.sha256,
    baseClockErrorMs: base.clockErrorMs, unichainClockErrorMs: uni.clockErrorMs,
    swapsWithUnexpectedFee: uni.rows.filter((r) => decodeV4(r[3]).fee !== 3000n).length,
  },
  enoughData: losingFromBase.length >= MIN_LOSING_TRADES,
  headlineLossShareLaterThan2s: late(all),
  clockShift: Object.fromEntries([-1000, 1000].map((s) => [s, late(run(2000, s).trades)])),
  delay: { losingTradesOpenedOnBase: delays.length, p25Ms: quantile(delays, 0.25), medianMs: quantile(delays, 0.5), p75Ms: quantile(delays, 0.75) },
  loss: {
    trades: all.length, volumeUsd: sum(all, (x) => x.volume), totalUsd: sum(all, loss), shareOfVolume: share(all, loss, (x) => x.volume),
    largestUsd: Math.max(0, ...all.map(loss)),
  },
  recovery: LATENCIES.map((latencyMs) => {
    const r = run(latencyMs);
    return {
      latencyMs, referencesPerDay: r.pushes / 7,
      extraPaidByOthersUsd: sum(r.trades, (x) => (x.loss > 0 ? 0 : x.extraFee)),
      byCause: Object.fromEntries(Object.entries(causes).map(([name, pick]) => {
        const t = r.trades.filter(pick);
        return [name, { losingTrades: t.filter((x) => x.loss > 0).length, lossUsd: sum(t, loss), recoveredUsd: sum(t, (x) => x.saving), shareRecovered: share(t, (x) => x.saving, loss) }];
      })),
    };
  }),
};

const out = join(import.meta.dirname, "..", "..", "results", "mainnet-replay-30bps");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 1));
