// EXPLORATORY: chosen after the planned result was known, so it can suggest ideas but not prove them.
// Splits the LP loss and the replayed saving by what opened the gap, at more latencies than planned.
//   node replay/explore.ts        (from bench/, after fetch.ts)
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootstrapShare, decodeV3, decodeV4, PRIMARY, replay, type Trade } from "./model.ts";

const START = Date.UTC(2026, 10, 26);
const END = Date.UTC(2026, 11, 3);
const HOUR = 3_600_000;

function load(chain: string) {
  const dir = join(import.meta.dirname, "data", chain);
  const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
  const rows = readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).flatMap((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as [number, number, string, string][]);
  rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return rows.map(([block, , , data]) => ({ block, t: meta.anchors[0].ms + (block - meta.anchors[0].block) * meta.blockMs, data }));
}
const lead = load("base").map((r) => ({ t: r.t, block: r.block, sqrtP: decodeV3(r.data) }));
const guarded = load("unichain").map((r) => { const d = decodeV4(r.data); return { t: r.t, sqrtP: d.sqrtP, a0: d.a0, a1: d.a1 }; });

const share = (trades: Trade[]) => {
  const h = Array.from({ length: (END - START) / HOUR }, () => ({ num: 0, den: 0 }));
  for (const x of trades) { const b = h[Math.floor((x.t - START) / HOUR)]; b.num += x.saving; b.den += x.loss; }
  return bootstrapShare(h, 10_000, 20261203);
};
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
      lossUsd: trades.reduce((a, x) => a + x.loss, 0), recoveredUsd: trades.reduce((a, x) => a + x.saving, 0), shareRecovered: share(trades),
    };
  });
}
writeFileSync(join(import.meta.dirname, "..", "..", "results", "mainnet-replay", "exploratory.json"), JSON.stringify(out, null, 2) + "\n");
for (const [name, rows] of Object.entries(out.groups) as [string, any[]][]) {
  console.log(`\n${name}: ${rows[0].losingTrades} losing trades, $${rows[0].lossUsd.toFixed(2)}`);
  for (const r of rows) console.log(`  ${String(r.latencyMs).padStart(5)} ms  recovered $${r.recoveredUsd.toFixed(2)}  ${(100 * r.shareRecovered.estimate).toFixed(1)}% [${(100 * r.shareRecovered.lo).toFixed(1)}, ${(100 * r.shareRecovered.hi).toFixed(1)}]`);
}
