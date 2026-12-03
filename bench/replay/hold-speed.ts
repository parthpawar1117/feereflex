// EXTRA ANALYSIS, not part of docs/EVALUATION-PLAN-3.md: what happens to the late settlement when the loop is slower?
//   node replay/hold-speed.ts --week=2026-11-19        (from bench/)
// Writes results/late-settlement/speed.json. The 0.05% pool, scaled settings, 0.10% hold. The Unichain clock is moved by
// +1 s, because its blocks appear more than a second later after their own timestamp than Base blocks (clock-lag.ts).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { END, load, share, START, toGuarded, toLead } from "./data.ts";
import { PRIMARY, replay, type Trade } from "./model.ts";

const lead = toLead(load("base", 2000));
const guarded = toGuarded(load("unichain", 1000)).map((g) => ({ ...g, t: g.t + 1000 }));
const recovered = (latencyMs: number, hold?: { bps: bigint; windowMs: number }) => {
  const t = replay(lead, guarded, PRIMARY, latencyMs, START, hold).trades.filter((x: Trade) => x.t >= START && x.t < END && x.cause === "lead");
  return share(t, (x) => x.savingWithHold, (x) => x.loss);
};
const loops = [500, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 10_000, 15_000, 30_000, 60_000];
const summary = {
  note: "Extra analysis on the test week of plan 3, 0.05% pool, Unichain clock +1 s. Share of the LP loss opened by Base moves that is recovered.",
  byLoopTime: loops.map((ms) => ({ loopSeconds: ms / 1000, hold6s: recovered(ms, { bps: 10n, windowMs: 6000 }), noHold: recovered(ms) })),
};
writeFileSync(join(import.meta.dirname, "..", "..", "results", "late-settlement", "speed.json"), JSON.stringify(summary, null, 2) + "\n");
const p = (s: any) => `${(100 * s.estimate).toFixed(1)}% [${(100 * s.lo).toFixed(1)}, ${(100 * s.hi).toFixed(1)}]`;
for (const r of summary.byLoopTime) console.log(`${String(r.loopSeconds).padStart(4)} s  hold 6 s: ${p(r.hold6s)}   no hold: ${p(r.noHold)}`);
