// EXPLORATORY: chosen after the planned result was known, so it can suggest ideas but not prove them.
// Splits the LP loss and the replayed saving by what opened the gap, at more latencies than planned.
//   node replay/explore.ts        (from bench/, after fetch.ts)
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { END, load, share, START, sum, toGuarded, toLead } from "./data.ts";
import { PRIMARY, replay, type Trade } from "./model.ts";

const lead = toLead(load("base", 2000));
const guarded = toGuarded(load("unichain", 1000));

const groups: Record<string, (x: Trade) => boolean> = {
  openedOnBase: (x) => x.cause === "lead",
  openedOnUnichainSameBlock: (x) => x.cause === "guarded" && x.delay === 0,
  openedOnUnichainLaterBlock: (x) => x.cause === "guarded" && x.delay > 0,
};
const out: any = { note: "Exploratory: chosen after the planned result was known.", groups: {} };
for (const [name, pick] of Object.entries(groups)) {
  out.groups[name] = [0, 200, 400, 600, 1000, 2000, 4000].map((latencyMs) => {
    const trades = replay(lead, guarded, PRIMARY, latencyMs, START).trades.filter((x) => x.t < END && pick(x));
    return {
      latencyMs, losingTrades: trades.filter((x) => x.loss > 0).length,
      lossUsd: sum(trades, (x) => x.loss), recoveredUsd: sum(trades, (x) => x.saving), shareRecovered: share(trades, (x) => x.saving, (x) => x.loss),
    };
  });
}
writeFileSync(join(import.meta.dirname, "..", "..", "results", "mainnet-replay", "exploratory.json"), JSON.stringify(out, null, 2) + "\n");
for (const [name, rows] of Object.entries(out.groups) as [string, any[]][]) {
  console.log(`\n${name}: ${rows[0].losingTrades} losing trades, $${rows[0].lossUsd.toFixed(2)}`);
  for (const r of rows) console.log(`  ${String(r.latencyMs).padStart(5)} ms  recovered $${r.recoveredUsd.toFixed(2)}  ${(100 * r.shareRecovered.estimate).toFixed(1)}% [${(100 * r.shareRecovered.lo).toFixed(1)}, ${(100 * r.shareRecovered.hi).toFixed(1)}]`);
}
