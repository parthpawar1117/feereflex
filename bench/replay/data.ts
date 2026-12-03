// Shared by the replay analyses: loads what fetch.ts downloaded, and the small statistics they report.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bootstrapShare, decodeV3, decodeV4, type Guarded, type Lead, type Trade } from "./model.ts";

const DESIGN_WEEK = "2026-11-26"; // the week of the first two studies
const week = process.argv.find((a) => a.startsWith("--week="))?.slice(7) ?? DESIGN_WEEK;
export const START = Date.parse(`${week}T00:00:00Z`);
export const END = START + 7 * 86_400_000;
export const dataDir = (chain: string) => join(import.meta.dirname, "data", week === DESIGN_WEEK ? chain : `${week}-${chain}`);
const HOUR = 3_600_000;

type Row = [block: number, logIndex: number, tx: string, data: string];
type Meta = { first: number; end: number; blockMs: number; anchors: { block: number; ms: number }[] };

/** Loads every chunk and refuses to continue if one is missing or out of order. */
export function load(chain: string, chunk: number) {
  const dir = dataDir(chain);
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

export const toLead = (d: ReturnType<typeof load>): Lead[] => d.rows.map(([block, , , data]) => ({ t: d.time(block), block, sqrtP: decodeV3(data) }));
export const toGuarded = (d: ReturnType<typeof load>): Guarded[] =>
  d.rows.map(([block, , , data]) => { const x = decodeV4(data); return { t: d.time(block), sqrtP: x.sqrtP, a0: x.a0, a1: x.a1 }; });

export const sum = (xs: Trade[], f: (x: Trade) => number) => xs.reduce((a, x) => a + f(x), 0);
export const quantile = (xs: number[], q: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] : null);
/** sum(num) / sum(den) with the planned bootstrap over whole hours. Hours without trades stay in. */
export function share(trades: Trade[], num: (x: Trade) => number, den: (x: Trade) => number) {
  const h = Array.from({ length: (END - START) / HOUR }, () => ({ num: 0, den: 0 }));
  for (const x of trades) {
    const b = h[Math.floor((x.t - START) / HOUR)];
    b.num += num(x);
    b.den += den(x);
  }
  return bootstrapShare(h, 10_000, 20261203);
}
