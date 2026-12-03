// Runs docs/EVALUATION-PLAN-3.md on a week that was not used for the design.
//   node replay/analyze-hold.ts --week=2026-11-19        (from bench/, after fetch.ts with the same --week)
// Writes results/late-settlement/summary.json.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { END, load, quantile, share, START, sum, toGuarded, toLead } from "./data.ts";
import { DEPLOYED, PRIMARY, replay, type Trade } from "./model.ts";

if (new Date(START).toISOString().slice(0, 10) !== "2026-11-19") throw new Error("the plan fixes the week: run with --week=2026-11-19");
const HOLD = { bps: 10n, windowMs: 6000 }; // fixed in the plan
const MIN_LOSING_TRADES = 30; // fixed in the plan

const base = load("base", 2000);
const lead = toLead(base);
const loss = (x: Trade) => x.loss;
const fromBase = (x: Trade) => (x.cause === "lead" ? x.loss : 0);

const pools = Object.fromEntries(([["0.05%", "unichain", PRIMARY], ["0.30%", "unichain-30bps", DEPLOYED]] as const).map(([name, chain, settings]) => {
  const uni = load(chain, 1000);
  const guarded = toGuarded(uni);
  const run = (latency: number, hold: typeof HOLD | undefined, shift = 0) => {
    const r = replay(lead, shift ? guarded.map((g) => ({ ...g, t: g.t + shift })) : guarded, settings, latency, START, hold);
    return { pushes: r.pushes, trades: r.trades.filter((x) => x.t >= START && x.t < END) };
  };
  const recovered = (trades: Trade[]) => share(trades, (x) => (x.cause === "lead" ? x.savingWithHold : 0), fromBase);
  const main = run(2000, HOLD);
  const t = main.trades;
  const others = t.filter((x) => x.loss === 0);
  const losing = t.filter((x) => fromBase(x) > 0);
  return [name, {
    data: { unichainSwaps: guarded.length, sha256: uni.sha256, clockErrorMs: uni.clockErrorMs },
    volumeUsd: sum(t, (x) => x.volume), trades: t.length, lossUsd: sum(t, loss), lossOpenedOnBaseUsd: sum(t, fromBase),
    losingTradesOpenedOnBase: losing.length, enoughData: losing.length >= MIN_LOSING_TRADES,
    medianDelayMs: quantile(losing.map((x) => x.delay), 0.5),
    lossShareLaterThan2s: share(t, (x) => (x.delay > 2000 ? fromBase(x) : 0), fromBase),
    recoveredOpenedOnBase: {
      withHold2s: recovered(t), withoutHold2s: recovered(run(2000, undefined).trades),
      withHold1s: recovered(run(1000, HOLD).trades), withHold4s: recovered(run(4000, HOLD).trades),
      withHold2sClockMinus1s: recovered(run(2000, HOLD, -1000).trades), withHold2sClockPlus1s: recovered(run(2000, HOLD, 1000).trades),
    },
    recoveredAllLoss2s: share(t, (x) => x.savingWithHold, loss),
    others: {
      trades: others.length, paidExtraUsd: sum(others, (x) => x.extraFee + x.lateFee),
      paidExtraBpsOfVolume: (1e4 * sum(others, (x) => x.extraFee + x.lateFee)) / sum(t, (x) => x.volume),
      shareFullyRefunded: others.filter((x) => x.lateFee === 0).length / others.length,
    },
    warningsPerDay: main.pushes / 7,
  }];
}));

const summary = {
  plan: "docs/EVALUATION-PLAN-3.md", window: { start: new Date(START).toISOString(), end: new Date(END).toISOString() },
  hold: { bps: Number(HOLD.bps), seconds: HOLD.windowMs / 1000 },
  baseSwaps: lead.length, baseSha256: base.sha256, baseClockErrorMs: base.clockErrorMs, pools,
};
writeFileSync(join(import.meta.dirname, "..", "..", "results", "late-settlement", "summary.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 1));
