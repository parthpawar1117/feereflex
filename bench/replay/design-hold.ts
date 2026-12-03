// DESIGN ONLY: how small can the held share be? Uses the week of the first two studies, whose results were already
// known, so it can shape the design but not prove it. The proof is docs/EVALUATION-PLAN-3.md, on another week.
//   node replay/design-hold.ts        (from bench/, after fetch.ts)
// Writes results/late-settlement/design.json.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { END, load, share, START, sum, toGuarded, toLead } from "./data.ts";
import { DEPLOYED, PRIMARY, replay, type Trade } from "./model.ts";

const lead = toLead(load("base", 2000));
const loss = (x: Trade) => x.loss;
const out: any = { note: "Design week, already seen. Not evidence that the design works.", pools: {} };
for (const [pool, settings] of [["unichain", PRIMARY], ["unichain-30bps", DEPLOYED]] as const) {
  const guarded = toGuarded(load(pool, 1000));
  out.pools[pool] = [0n, 2n, 5n, 10n, 20n, 50n, 100n].flatMap((bps) => (bps === 10n ? [1000, 2000, 4000] : [2000]).map((latencyMs) => {
    const trades = replay(lead, guarded, settings, latencyMs, START, { bps, windowMs: 6000 }).trades.filter((x) => x.t < END);
    const onBase = trades.filter((x) => x.cause === "lead");
    const others = trades.filter((x) => x.loss === 0);
    return {
      holdBps: Number(bps), latencyMs,
      recoveredOpenedOnBase: share(onBase, (x) => x.savingWithHold, loss),
      recoveredAll: share(trades, (x) => x.savingWithHold, loss),
      paidByOthersUsd: sum(others, (x) => x.extraFee + x.lateFee),
      paidByOthersBpsOfVolume: (1e4 * sum(others, (x) => x.extraFee + x.lateFee)) / sum(trades, (x) => x.volume),
      othersFullyRefunded: others.filter((x) => x.lateFee === 0).length / others.length,
    };
  }));
  console.log(pool);
  for (const r of out.pools[pool]) console.log(`  hold ${String(r.holdBps).padStart(3)} bps at ${r.latencyMs} ms: Base-opened ${(100 * r.recoveredOpenedOnBase.estimate).toFixed(1)}% [${(100 * r.recoveredOpenedOnBase.lo).toFixed(1)}, ${(100 * r.recoveredOpenedOnBase.hi).toFixed(1)}], all ${(100 * r.recoveredAll.estimate).toFixed(1)}%, others paid $${r.paidByOthersUsd.toFixed(2)} (${r.paidByOthersBpsOfVolume.toFixed(3)} bps), fully refunded ${(100 * r.othersFullyRefunded).toFixed(1)}%`);
}
const dir = join(import.meta.dirname, "..", "..", "results", "late-settlement");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "design.json"), JSON.stringify(out, null, 2) + "\n");
