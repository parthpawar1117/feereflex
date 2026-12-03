// Runs the study in docs/EVALUATION-PLAN.md on the files downloaded by fetch.ts.
//   node replay/analyze.ts        (from bench/)
// Writes results/mainnet-replay/summary.json and largest-losses.csv.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootstrapShare, decodeV3, decodeV4, PRIMARY, replay, SECONDARY, type Guarded, type Lead, type Trade } from "./model.ts";

const START = Date.UTC(2026, 10, 26);
const END = Date.UTC(2026, 11, 3);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RESAMPLES = 10_000;
const SEED = 20261203;
const LATENCIES = [1000, 2000, 4000, 7000];

type Row = [block: number, logIndex: number, tx: string, data: string];
type Meta = { first: number; end: number; blockMs: number; anchors: { block: number; ms: number }[] };

/** Loads every chunk and refuses to continue if one is missing or out of order. */
function load(chain: string, chunk: number) {
  const dir = join(import.meta.dirname, "data", chain);
  const meta: Meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
  const hash = createHash("sha256");
  const rows: Row[] = [];
  for (let from = meta.first; from < meta.end; from += chunk) {
    const text = readFileSync(join(dir, `${from}.json`), "utf8");
    hash.update(text);
    for (const r of JSON.parse(text) as Row[]) {
      if (r[0] < from || r[0] >= from + chunk) throw new Error(`block ${r[0]} is in the wrong chunk`);
      rows.push(r);
    }
  }
  rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0] === rows[i - 1][0] && rows[i][1] === rows[i - 1][1]) throw new Error(`duplicate log in block ${rows[i][0]}`);
  }
  const time = (block: number) => meta.anchors[0].ms + (block - meta.anchors[0].block) * meta.blockMs;
  const clockErrorMs = Math.max(...meta.anchors.map((a) => Math.abs(time(a.block) - a.ms)));
  if (clockErrorMs > 1000) throw new Error(`${chain}: block schedule is off by ${clockErrorMs} ms`);
  return { rows, time, clockErrorMs, sha256: hash.digest("hex") };
}

const base = load("base", 2000);
const uni = load("unichain", 1000);
const lead: Lead[] = base.rows.map(([block, , , data]) => ({ t: base.time(block), block, sqrtP: decodeV3(data) }));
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

const sum = (xs: Trade[], f: (x: Trade) => number) => xs.reduce((a, x) => a + f(x), 0);
/** Hourly totals for the bootstrap. Hours without trades stay in, as zeros. */
const hourly = (trades: Trade[], num: (x: Trade) => number, den: (x: Trade) => number) => {
  const h = Array.from({ length: (END - START) / HOUR }, () => ({ num: 0, den: 0 }));
  for (const x of trades) {
    const b = h[Math.floor((x.t - START) / HOUR)];
    b.num += num(x);
    b.den += den(x);
  }
  return h;
};
const share = (trades: Trade[], num: (x: Trade) => number, den: (x: Trade) => number) => bootstrapShare(hourly(trades, num, den), RESAMPLES, SEED);
const quantile = (xs: number[], q: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] : null);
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
