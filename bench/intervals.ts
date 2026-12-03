// Adds 95% intervals to the recorded 14-loop testnet run. Reads the JSON only, no network.
//   node intervals.ts        (from bench/)
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { ROOT } from "./lib/env.ts";
import { percentile } from "./lib/math.ts";
import { medianInterval, proportionInterval } from "./lib/stats.ts";
import { bootstrapShare } from "./replay/model.ts";

const SOURCE = "live-2026-11-15T14-03-05-394Z.json";
const { runs } = JSON.parse(readFileSync(resolve(ROOT, "results", SOURCE), "utf8"));
const delivered = runs.filter((r: any) => r.callback);

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const proportion = (k: number, n: number) => {
  const i = proportionInterval(k, n);
  return `| ${k}/${n} | ${pct(i.lo)} to ${pct(i.hi)} | exact (Clopper-Pearson) |`;
};
const median = (xs: number[], unit: string) => {
  const i = medianInterval(xs);
  return `| ${percentile(xs, 50)} ${unit} | ${i.lo} to ${i.hi} ${unit} | ordered values, ${pct(i.coverage)} coverage |`;
};

// Same conservative accounting as summary.ts: a loop where the arbitrageur lost money counts as 0.
const units = (s: string) => Number(BigInt(s)) / 1e18;
const saving = (rs: any[]) =>
  rs.map((r) => {
    const control = units(r.arb.control.profit) + units(r.cleanup.control.profit);
    const guarded = Math.max(0, units(r.arb.guarded.profit) + units(r.cleanup.guarded.profit));
    return { num: control - guarded, den: control };
  });
const later = runs.filter((r: any) => r.delayMs >= 4000);
const early = runs.filter((r: any) => r.delayMs < 4000);
const each = saving(later).map((x) => x.num / x.den);
const overall = bootstrapShare(saving(runs), 10_000, 20261203);
const charged = (rs: any[]) => rs.filter((r) => r.arb.guarded.paidFee > 3000).length;

const text = `# Confidence intervals for the testnet run

Source: \`${SOURCE}\` (${runs.length} loops). Made by \`bench/intervals.ts\`.

**This analysis is after the fact.** The loops were recorded on 2026-11-15 and their results were known
before these intervals were chosen. It is not part of the plan in \`docs/EVALUATION-PLAN.md\`.

| Measure | Result | 95% interval | Method |
|---|---|---|---|
| Loops delivered ${proportion(delivered.length, runs.length)}
| Median full loop, chain time ${median(delivered.map((r: any) => r.latency.fullLoopChainSec), "s")}
| Median full loop, wall clock ${median(delivered.map((r: any) => r.latency.fullLoopWallMs), "ms")}
| Arbitrage charged the higher fee, sent 0 to 2 s after the move ${proportion(charged(early), early.length)}
| Arbitrage charged the higher fee, sent 4 s or more after the move ${proportion(charged(later), later.length)}
| LP loss avoided, all loops | ${pct(overall.estimate)} | ${pct(overall.lo)} to ${pct(overall.hi)} | bootstrap over loops |

## How to read this

- **${delivered.length} out of ${runs.length} does not mean 100% reliable.** The data is also consistent with a true delivery rate
  as low as ${pct(proportionInterval(delivered.length, runs.length).lo)}.
- **The p95 we quote elsewhere is the slowest of ${runs.length} loops.** A sample this small can't give a useful
  interval for a 95th percentile, so treat it as "the worst we saw".
- **The overall LP figure depends on the delays we chose.** The benchmark bot waited 0, 2, 4, 6 or 10 s.
  A different mix would give a different average. The interval covers repeating this mix, not real markets.
- **When the trade came 4 s or more after the move**, the loss avoided was ${pct(Math.min(...each))} to ${pct(Math.max(...each))} in every one of
  the ${later.length} loops. It is this steady because the fee formula sets it, so more loops would add little.
- All of it comes from one session on testnets, with our own pools and our own bot.
`;
writeFileSync(resolve(ROOT, "results", "CONFIDENCE-INTERVALS.md"), text);
console.log(text);
