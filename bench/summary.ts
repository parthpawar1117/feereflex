// Turns a benchmark JSON into results/SUMMARY-<label>.md (+ CSV). Every number in the summary is
// computed from the per-loop records, which carry the tx hashes that prove them.
//
//   node summary.ts results/live-....json
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { resolve, basename } from "node:path";
import { ROOT } from "./lib/env.ts";
import { percentile } from "./lib/math.ts";

const arg = process.argv.slice(2).find((x) => !x.startsWith("--"));
const file = arg
  ? resolve(arg)
  : (() => {
      const dir = resolve(ROOT, "results");
      const files = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => resolve(dir, f));
      if (!files.length) throw new Error("no results/*.json yet");
      return files.sort((x, y) => statSync(y).mtimeMs - statSync(x).mtimeMs)[0];
    })();
const { meta, runs, signConvention } = JSON.parse(readFileSync(file, "utf8"));
const simulated = String(meta.label).startsWith("rehearsal");

const EXPLORER = {
  base: "https://sepolia.basescan.org/tx/",
  uni: "https://sepolia.uniscan.xyz/tx/",
  lasna: "https://lasna.reactscan.net/tx/",
};
const link = (kind: keyof typeof EXPLORER, tx?: string) => (tx ? (simulated ? `\`${tx.slice(0, 10)}…\`` : `[${tx.slice(0, 10)}…](${EXPLORER[kind]}${tx})`) : "–");
const fmt = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "–");
const stats = (xs: number[]) => ({ n: xs.length, min: Math.min(...xs), p50: percentile(xs, 50), p95: percentile(xs, 95), max: Math.max(...xs) });

const delivered = runs.filter((r: any) => r.callback);
const wall = delivered.map((r: any) => r.latency.fullLoopWallMs);
const chain = delivered.map((r: any) => r.latency.fullLoopChainSec);
const lasnaLeg = delivered.map((r: any) => r.latency.lasnaLegSec).filter((x: any) => typeof x === "number");

// LP savings: value the arbitrageur extracted from each pool. Savings = 1 - guarded / control.
const big = (s: string) => BigInt(s);
// Conservative accounting: if the arbitrageur LOST money on the guarded pool (it sized its trade for
// the base fee and the higher fee landed first), we count that loop's extraction as 0, not as a gain
// for LPs. Otherwise "savings" can exceed 100%, which is true but misleading as a headline.
type Row = {
  delay: number; n: number; toxicHits: number; arbLosses: number;
  firstG: bigint; firstC: bigint; totalG: bigint; totalC: bigint; totalGClamped: bigint;
};
const byDelay = new Map<number, Row>();
// A first arbitrage that was sent but reverted would otherwise count as "0 extracted": exclude the
// loop instead, and report how many were excluded.
const reverted = (s: any) => Boolean(s.tx) && s.skipped;
const excluded = runs.filter((r: any) => reverted(r.arb.guarded) || reverted(r.arb.control));
const cleanupReverts = runs.reduce(
  (n: number, r: any) => n + (r.cleanup.guarded.reverts ?? 0) + (r.cleanup.control.reverts ?? 0),
  0,
);
for (const r of runs) {
  if (excluded.includes(r)) continue;
  const row = byDelay.get(r.delayMs) ??
    { delay: r.delayMs, n: 0, toxicHits: 0, arbLosses: 0, firstG: 0n, firstC: 0n, totalG: 0n, totalC: 0n, totalGClamped: 0n };
  row.n++;
  if ((r.arb.guarded.paidFee ?? 0) > 3000) row.toxicHits++;
  const g = big(r.arb.guarded.profit) + big(r.cleanup.guarded.profit);
  if (g < 0n) row.arbLosses++;
  row.firstG += big(r.arb.guarded.profit);
  row.firstC += big(r.arb.control.profit);
  row.totalG += g;
  row.totalGClamped += g < 0n ? 0n : g;
  row.totalC += big(r.arb.control.profit) + big(r.cleanup.control.profit);
  byDelay.set(r.delayMs, row);
}
const pct = (g: bigint, c: bigint) => (c > 0n ? Number(((c - g) * 10000n) / c) / 100 : NaN);
const rows = [...byDelay.values()].sort((x, y) => x.delay - y.delay);
const all = rows.reduce(
  (acc, r) => ({ g: acc.g + r.totalG, gc: acc.gc + r.totalGClamped, c: acc.c + r.totalC }),
  { g: 0n, gc: 0n, c: 0n },
);
const tok = (x: bigint) => (Number(x) / 1e18).toFixed(2);

const L: string[] = [];
L.push(`# FeeReflex benchmark: ${meta.label}`);
L.push("");
if (simulated)
  L.push(`> **Rehearsal, not a live result.** Run on local forks of Base Sepolia, Unichain Sepolia and Lasna with a local stand-in for Reactive Network (bench/relay-sim.ts). The latency below is the stand-in's configured delay, not Reactive Omni's. It proves the pipeline and the accounting work end to end.`);
L.push("");
L.push(`Source: \`${basename(file)}\` · commit \`${meta.commit}\` · started ${meta.startedAt} · ${runs.length} loops · shock ±${meta.params.shockBps} bps · Swap event sign convention detected: ${signConvention}`);
L.push("");
L.push("## Full-loop latency (lead swap on Base → reference stored by the hook on Unichain)");
L.push("");
L.push(`Delivered: **${delivered.length}/${runs.length}** loops.`);
L.push("");
L.push("| Measure | n | min | p50 | p95 | max |");
L.push("|---|---|---|---|---|---|");
if (wall.length) {
  const w = stats(wall);
  L.push(`| Wall clock: origin receipt seen → callback seen (ms) | ${w.n} | ${w.min} | ${w.p50} | ${w.p95} | ${w.max} |`);
  const c = stats(chain);
  if (!simulated)
    L.push(`| Chain timestamps: origin block → callback block (s, 1 s resolution) | ${c.n} | ${c.min} | ${c.p50} | ${c.p95} | ${c.max} |`);
}
if (simulated) {
  L.push("");
  L.push("Chain-timestamp rows are omitted: auto-mining forks advance their clock at least 1 s per block, so under heavy traffic fork time runs ahead of wall-clock time and the numbers are meaningless. On live chains they are reported.");
} else if (lasnaLeg.length) {
  const l = stats(lasnaLeg as number[]);
  L.push(`| Origin block → Lasna react tx (s) | ${l.n} | ${l.min} | ${l.p50} | ${l.p95} | ${l.max} |`);
  if (l.min < 0) L.push(`
Negative Lasna-leg values are clock skew: Base and Lasna timestamps both have 1 s resolution and are set by different sequencers, so this leg is "within about 1 s", not faster than light.`);
}
L.push("");
L.push("Wall-clock figures include RPC polling (every " + meta.params.pollMs + " ms), so they are an upper bound on the true loop time.");
L.push("");
L.push("## LP savings vs arbitrageur speed");
L.push("");
L.push("After each shock, a rational arbitrageur trades the guarded pool and an identical plain 0.30% control pool after the same delay, then keeps trading both until neither is profitable. Extraction = arbitrageur profit valued at the true (lead) price, which is exactly what LPs lose.");
L.push("");
L.push("**Headline metric is the conservative one:** a loop where the arbitrageur lost money on the guarded pool counts as 0 extraction, not as a gain for LPs. \"Delay\" is when the benchmark bot *sends* its trade after seeing the origin receipt over a public RPC; the trade executes about a Unichain block later.");
L.push("");
L.push("| Arb send delay | loops | arb paid FeeReflex fee | arb lost money | extracted from control | extracted from guarded | LP loss reduction (conservative) | raw |");
L.push("|---|---|---|---|---|---|---|---|");
for (const r of rows)
  L.push(
    `| ${r.delay} ms | ${r.n} | ${r.toxicHits}/${r.n} | ${r.arbLosses}/${r.n} | ${tok(r.totalC)} | ${tok(r.totalG)} | **${fmt(pct(r.totalGClamped, r.totalC))}%** | ${fmt(pct(r.totalG, r.totalC))}% |`,
  );
L.push(
  `| **all** | ${runs.length} | ${rows.reduce((s, r) => s + r.toxicHits, 0)}/${runs.length} | ${rows.reduce((s, r) => s + r.arbLosses, 0)}/${runs.length} | ${tok(all.c)} | ${tok(all.g)} | **${fmt(pct(all.gc, all.c))}%** | ${fmt(pct(all.g, all.c))}% |`,
);
L.push("");
L.push("Amounts are test-token units (token1 of the guarded pool), valued at the lead pool's post-shock price.");
L.push(`Loops excluded because a first arbitrage reverted: ${excluded.length}. Clean-up swaps that reverted: ${runs.some((r: any) => r.cleanup.guarded.reverts !== undefined) ? cleanupReverts : "not recorded in this file (pre-fix benchmark version)"}.`);
L.push("");
// Gas per leg, straight from receipts. Missing fields (older result files) are skipped.
const gasOf = (xs: any[]) => xs.filter((x) => x !== undefined && x !== null).map(Number);
const gasRows: [string, number[]][] = [
  ["Base: lead-pool shock swap (benchmark's own trade)", gasOf(runs.map((r: any) => r.origin.gasUsed))],
  ["Lasna: react() that requested the callback", gasOf(runs.map((r: any) => r.lasna?.gasUsed))],
  ["Unichain: callback tx (setReference via proxy)", gasOf(runs.map((r: any) => r.callback?.gasUsed))],
  ["Unichain: arb swap, guarded pool (incl. hook beforeSwap)", gasOf(runs.map((r: any) => r.arb.guarded.gasUsed))],
  ["Unichain: arb swap, control pool (no hook)", gasOf(runs.map((r: any) => r.arb.control.gasUsed))],
];
if (gasRows.some(([, xs]) => xs.length)) {
  L.push("## Gas per transaction (from receipts)");
  L.push("");
  L.push("| Transaction | n | p50 | max |");
  L.push("|---|---|---|---|");
  for (const [name, xs] of gasRows) if (xs.length) L.push(`| ${name} | ${xs.length} | ${percentile(xs, 50).toLocaleString("en-US")} | ${Math.max(...xs).toLocaleString("en-US")} |`);
  const g = gasRows[3][1], c = gasRows[4][1];
  if (g.length && c.length)
    L.push(`\nHook overhead per swap (guarded p50 − control p50): **${(percentile(g, 50) - percentile(c, 50)).toLocaleString("en-US")} gas**.`);
  L.push("");
}
L.push("## Every loop");
L.push("");
L.push("| # | delay | origin (Base) | react (Lasna) | callback (Unichain) | loop ms | guarded arb fee | control arb fee |");
L.push("|---|---|---|---|---|---|---|---|");
for (const r of runs)
  L.push(
    `| ${r.i} | ${r.delayMs} | ${link("base", r.origin.tx)} | ${link("lasna", r.lasna?.tx)} | ${link("uni", r.callback?.tx)} | ${r.latency?.fullLoopWallMs ?? "–"} | ${r.arb.guarded.paidFee ?? "skip"} | ${r.arb.control.paidFee ?? "skip"} |`,
  );
L.push("");

const outName = process.argv.find((x) => x.startsWith("--out-name="))?.split("=")[1] ?? meta.label;
const outMd = resolve(ROOT, "results", `SUMMARY-${outName}.md`);
writeFileSync(outMd, L.join("\n"));
const csv = ["loop,delay_ms,direction,loop_wall_ms,loop_chain_s,lasna_leg_s,guarded_fee,control_fee,guarded_profit_first,control_profit_first,guarded_profit_total,control_profit_total"];
for (const r of runs)
  csv.push(
    [r.i, r.delayMs, r.direction, r.latency?.fullLoopWallMs ?? "", r.latency?.fullLoopChainSec ?? "", r.latency?.lasnaLegSec ?? "", r.arb.guarded.paidFee ?? "", r.arb.control.paidFee ?? "",
      r.arb.guarded.profit, r.arb.control.profit, (big(r.arb.guarded.profit) + big(r.cleanup.guarded.profit)).toString(), (big(r.arb.control.profit) + big(r.cleanup.control.profit)).toString()].join(","),
  );
writeFileSync(resolve(ROOT, "results", `${outName}.csv`), csv.join("\n"));
console.log(L.join("\n"));
console.log(`\nwrote ${outMd}`);
