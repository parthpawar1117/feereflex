// Runs the study in docs/EVALUATION-PLAN.md on the files downloaded by fetch.ts.
//   node replay/analyze.ts        (from bench/)
// Writes results/mainnet-replay/summary.json and largest-losses.csv.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { END, load, quantile, share, START, sum, toLead } from "./data.ts";
import { decodeV4, PRIMARY, replay, SECONDARY, type Guarded, type Trade } from "./model.ts";

const DAY = 86_400_000;
const LATENCIES = [1000, 2000, 4000, 7000];

const base = load("base", 2000);
const uni = load("unichain", 1000);
const lead = toLead(base);
const txOf = new Map<Guarded, string>();
let signErrors = 0;
let feeErrors = 0;
const guarded: Guarded[] = uni.rows.map(([block, , tx, data], i) => {
  const d = decodeV4(data);
  if (d.fee !== 500n) feeErrors++;
  // The trader's side: someone who receives ETH pushes the price up.
  const before = i ? decodeV4(uni.rows[i - 1][3]).sqrtP : d.sqrtP;
  if ((d.a0 > 0n && d.sqrtP < before) || (d.a0 < 0n && d.sqrtP > before)) signErrors++;
  const g = { t: uni.time(block), sqrtP: d.sqrtP, a0: d.a0, a1: d.a1 };
  txOf.set(g, tx);
  return g;
});

const fromBase = (x: Trade) => (x.cause === "lead" ? x.loss : 0);
const run = (s: typeof PRIMARY, latency: number, shift = 0) =>
  replay(lead, shift ? guarded.map((g) => ({ ...g, t: g.t + shift })) : guarded, s, latency, START);
const inWindow = (trades: Trade[]) => trades.filter((x) => x.t >= START && x.t < END);

const main = run(PRIMARY, 2000);
const all = inWindow(main.trades);
const losing = all.filter((x) => x.loss > 0);
const lateShare = (trades: Trade[], ms: number) => share(trades, (x) => (x.delay > ms ? fromBase(x) : 0), fromBase);
const delays = losing.filter((x) => x.cause === "lead").map((x) => x.delay);

const recovery = (s: typeof PRIMARY) =>
  LATENCIES.map((latencyMs) => {
    const r = run(s, latencyMs);
    const trades = inWindow(r.trades);
    return {
      latencyMs,
      recoveredUsd: sum(trades, (x) => x.saving),
      shareOfLoss: share(trades, (x) => x.saving, (x) => x.loss),
      // Extra fees that are not an LP loss avoided: paid by trades that took nothing from LPs.
      extraPaidByOthersUsd: sum(trades, (x) => (x.loss > 0 ? 0 : x.extraFee)),
      extraPaidByOthersTrades: trades.filter((x) => x.loss === 0 && x.extraFee > 0).length,
      referencesPerDay: r.pushes / 7,
    };
  });

const summary = {
  plan: "docs/EVALUATION-PLAN.md",
  window: { start: new Date(START).toISOString(), end: new Date(END).toISOString() },
  data: {
    baseSwaps: lead.length, unichainSwaps: guarded.length,
    baseSha256: base.sha256, unichainSha256: uni.sha256,
    baseClockErrorMs: base.clockErrorMs, unichainClockErrorMs: uni.clockErrorMs,
    swapsWithUnexpectedFee: feeErrors, swapsWithUnexpectedSign: signErrors,
  },
  loss: {
    volumeUsd: sum(all, (x) => x.volume), trades: all.length,
    staleTrades: all.filter((x) => x.stale).length, losingTrades: losing.length,
    totalUsd: sum(all, (x) => x.loss), openedOnBaseUsd: sum(all, fromBase),
    shareOfVolume: share(all, (x) => x.loss, (x) => x.volume),
  },
  delay: {
    tradesOpenedOnBase: delays.length,
    medianMs: quantile(delays, 0.5), p25Ms: quantile(delays, 0.25), p75Ms: quantile(delays, 0.75),
    headlineLossShareLaterThan2s: lateShare(all, 2000),
    lossShareLaterThan: Object.fromEntries(LATENCIES.map((l) => [l, lateShare(all, l)])),
    clockShift: Object.fromEntries([-1000, 1000].map((s) => [s, lateShare(inWindow(run(PRIMARY, 2000, s).trades), 2000)])),
  },
  recovery: { primary: recovery(PRIMARY), secondary: recovery(SECONDARY) },
  byDay: Array.from({ length: 7 }, (_, d) => {
    const day = all.filter((x) => x.t >= START + d * DAY && x.t < START + (d + 1) * DAY);
    const den = sum(day, fromBase);
    const loss = sum(day, (x) => x.loss);
    return {
      day: new Date(START + d * DAY).toISOString().slice(0, 10), trades: day.length, volumeUsd: sum(day, (x) => x.volume), lossUsd: loss,
      lossShareLaterThan2s: den ? sum(day, (x) => (x.delay > 2000 ? fromBase(x) : 0)) / den : null,
      recoveredShareAt2s: loss ? sum(day, (x) => x.saving) / loss : null,
    };
  }),
};

const out = join(import.meta.dirname, "..", "..", "results", "mainnet-replay");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2) + "\n");

// The 50 largest losses with their transactions, so anyone can check them on an explorer.
const reported = guarded.filter((g) => g.t >= START);
if (reported.length !== main.trades.length) throw new Error("trades and swaps don't line up");
const top = main.trades.map((x, i) => ({ x, tx: txOf.get(reported[i])! })).filter(({ x }) => x.t < END).sort((a, b) => b.x.loss - a.x.loss).slice(0, 50);
writeFileSync(
  join(out, "largest-losses.csv"),
  "time_utc,unichain_tx,lp_loss_usd,delay_ms,gap_opened_on,saving_at_2s_usd\n" +
    top.map(({ x, tx }) => [new Date(x.t).toISOString(), tx, x.loss.toFixed(2), x.delay, x.cause === "lead" ? "base" : "unichain", x.saving.toFixed(2)].join(",")).join("\n") + "\n",
);
console.log(JSON.stringify(summary, null, 1));
