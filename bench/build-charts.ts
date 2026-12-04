// Draws the README charts in docs/images/*.svg from the result files, so no number in them is typed by hand.
//   node build-charts.ts        (from bench/)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { percentile } from "./lib/math.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => JSON.parse(readFileSync(join(root, "results", p), "utf8"));
const latency = read("latency/summary.json");
const speed = read("late-settlement/speed.json").byLoopTime.filter((x: any) => x.loopSeconds <= 10);
const pools: [string, any][] = Object.entries(read("late-settlement/summary.json").pools);
const live = readdirSync(join(root, "results/late-settlement")).filter((f) => f.startsWith("live-")).sort()
  .flatMap((f) => read(`late-settlement/${f}`).runs).filter((r: any) => !r.error);
const HOLD_S = 6;

// The charts carry their own dark surface, so they look the same in GitHub's light and dark themes.
const W = 880, OURS = "#338ced", PLAIN = "#e76624", INK = "#f0f4fa", SOFT = "#a9b4c4", GRID = "#252c38", SURFACE = "#0d1117";
const FONT = "-apple-system, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";
const pct = (x: number) => `${Math.round(100 * x)}%`;
const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const text = (x: number, y: number, s: string, o: { size?: number; fill?: string; anchor?: string; weight?: number } = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size ?? 17}" fill="${o.fill ?? INK}" text-anchor="${o.anchor ?? "start"}" font-weight="${o.weight ?? 400}">${s}</text>`;
const line = (x1: number, y1: number, x2: number, y2: number, stroke = GRID, width = 1, dash = "") =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
const bar = (x: number, y: number, w: number, h: number, fill: string) => // rounded only at the data end
  `<path d="M${x} ${y}h${Math.max(0, w - 4)}q4 0 4 4v${h - 8}q0 4 -4 4h${-Math.max(0, w - 4)}z" fill="${fill}"/>`;

mkdirSync(join(root, "docs/images"), { recursive: true });
function save(name: string, height: number, title: string, desc: string, body: string[]) {
  writeFileSync(join(root, "docs/images", `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${height}" width="${W}" height="${height}" role="img" font-family="${FONT}">
<title>${title}</title>
<desc>${desc}</desc>
<rect width="${W}" height="${height}" fill="${SURFACE}"/>
${body.join("\n")}
</svg>
`);
  console.log(`${name}.svg: ${desc}`);
}

// ------------------------------------------------------------------ the four headline numbers
const early = live.filter((r: any) => r.bot.tradedBeforeWarning !== false || BigInt(r.bot.lateFee) > 0n);
const charged = early.filter((r: any) => r.bot.lateFee === r.bot.held).length;
const refunded = live.filter((r: any) => r.user.refund === r.user.held).length;
const busy = pools[0][1].recoveredOpenedOnBase;
const at = (s: number) => speed.find((x: any) => x.loopSeconds === s);
{
  const tiles = [
    [sec(latency.hookKnows.p50), "median full loop", `${latency.delivered} of ${latency.loops} loops arrived`],
    [`${charged} of ${early.length}`, "early trades charged", "our own fast bot, live"],
    [pct(at(2).hold6s.estimate), "of the loss recovered", `in a replay. No hold: ${pct(at(2).noHold.estimate)}`],
    [`${refunded} of ${live.length}`, "ordinary traders", "got everything back"],
  ];
  save("numbers", 176, "Headline results", tiles.map((t) => t.join(" ")).join("; "), tiles.flatMap(([big, a, b], i) => {
    const x = 28 + i * 216;
    return [i ? line(x - 18, 36, x - 18, 140) : "", text(x, 82, big, { size: 42, weight: 700 }), text(x, 114, a, { size: 17 }), text(x, 138, b, { size: 15, fill: SOFT })];
  }));
}

// ------------------------------------------------------------------ every timed loop against the hold
{
  const L = 40, R = 850, base = 262, x = (s: number) => L + ((R - L) * s) / 8;
  const k = latency.hookKnows, bins = new Map<number, number>();
  const dots = [...latency.samples].sort((a: number, b: number) => a - b).map((ms: number) => {
    const b = Math.floor(ms / 125), n = bins.get(b) ?? 0;
    bins.set(b, n + 1);
    return `<circle cx="${x((b + 0.5) * 0.125).toFixed(1)}" cy="${base - 9 - n * 13}" r="5.5" fill="${OURS}"/>`;
  });
  save("loops", 340, "Every timed loop arrived before the hold ended",
    `${latency.samples.length} timed loops: median ${sec(k.p50)}, 95th percentile ${sec(k.p95)}, slowest ${sec(k.max)}; the hold ends after ${HOLD_S} s`, [
      text(28, 40, `All ${latency.samples.length} timed loops beat the ${HOLD_S}-second hold`, { size: 22, weight: 700 }),
      text(28, 66, "One dot is one live loop, from the Base swap until our hook on Unichain knows the price", { size: 16, fill: SOFT }),
      `<rect x="${x(HOLD_S)}" y="92" width="${R - x(HOLD_S)}" height="${base - 92}" fill="${PLAIN}" opacity="0.14"/>`,
      line(x(HOLD_S), 92, x(HOLD_S), base, PLAIN, 2),
      text(x(HOLD_S) + 12, 118, "Too late:", { weight: 700 }), text(x(HOLD_S) + 12, 140, "the hold has ended", { size: 16 }),
      ...dots,
      line(L, base, R, base, SOFT),
      ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((s) => text(x(s), base + 24, `${s} s`, { size: 15, fill: SOFT, anchor: "middle" })),
      ...([["Median", k.p50], ["95th percentile", k.p95], ["Slowest", k.max]] as [string, number][]).map(([n, v], i) => text(L + i * 215, base + 60, `${n} <tspan font-weight="700">${sec(v)}</tspan>`)),
    ]);
}

// ------------------------------------------------------------------ the cliff
{
  const L = 70, R = 700, T = 96, B = 330, x = (s: number) => L + ((R - L) * s) / 10, y = (v: number) => B - ((B - T) * v) / 0.8;
  const path = (k: string) => speed.map((p: any, i: number) => `${i ? "L" : "M"}${x(p.loopSeconds).toFixed(1)} ${y(p[k].estimate).toFixed(1)}`).join("");
  const band = (k: string, fill: string) => `<path d="${speed.map((p: any, i: number) => `${i ? "L" : "M"}${x(p.loopSeconds).toFixed(1)} ${y(p[k].hi).toFixed(1)}`).join("")}${[...speed].reverse().map((p: any) => `L${x(p.loopSeconds).toFixed(1)} ${y(p[k].lo).toFixed(1)}`).join("")}z" fill="${fill}" opacity="0.22"/>`;
  const dot = (k: string, fill: string) => speed.map((p: any) => `<circle cx="${x(p.loopSeconds).toFixed(1)}" cy="${y(p[k].estimate).toFixed(1)}" r="5" fill="${fill}" stroke="${SURFACE}" stroke-width="2"/>`).join("");
  const a = x(latency.hookKnows.min / 1000), b = x(latency.hookKnows.max / 1000), last = speed.at(-1);
  save("cliff", 400, "A slower loop falls off a cliff",
    speed.map((p: any) => `${p.loopSeconds} s loop: ${pct(p.hold6s.estimate)} recovered with the hold, ${pct(p.noHold.estimate)} without`).join("; "), [
      text(28, 40, `At 2 s we recover ${pct(at(2).hold6s.estimate)}. At 8 s, only ${pct(at(8).hold6s.estimate)}`, { size: 22, weight: 700 }),
      text(28, 66, "Share of the loss from Base price moves that LPs get back. Replay of a real 0.05% pool", { size: 16, fill: SOFT }),
      ...[0, 0.2, 0.4, 0.6, 0.8].flatMap((v) => [line(L, y(v), R, y(v)), text(L - 12, y(v) + 5, pct(v), { size: 15, fill: SOFT, anchor: "end" })]),
      `<rect x="${a}" y="${T}" width="${b - a}" height="${B - T}" fill="${INK}" opacity="0.08"/>`,
      text((a + b) / 2, y(0.3), "our live loops", { size: 16, anchor: "middle" }), text((a + b) / 2, y(0.3) + 21, `${sec(latency.hookKnows.min)} to ${sec(latency.hookKnows.max)}`, { size: 16, anchor: "middle", weight: 700 }),
      band("noHold", PLAIN), band("hold6s", OURS),
      `<path d="${path("noHold")}" fill="none" stroke="${PLAIN}" stroke-width="2.5"/>`, dot("noHold", PLAIN),
      `<path d="${path("hold6s")}" fill="none" stroke="${OURS}" stroke-width="2.5"/>`, dot("hold6s", OURS),
      ...[0, 2, 4, 6, 8, 10].map((s) => text(x(s), B + 24, `${s} s`, { size: 15, fill: SOFT, anchor: "middle" })),
      text((L + R) / 2, B + 52, "Time of the full loop", { size: 15, fill: SOFT, anchor: "middle" }),
      `<rect x="722" y="${y(0.6) - 12}" width="14" height="14" fill="${OURS}"/>`, text(744, y(0.6), "0.10% hold"),
      `<rect x="722" y="${y(0.6) + 18}" width="14" height="14" fill="${PLAIN}"/>`, text(744, y(0.6) + 30, "No hold"),
      text(x(last.loopSeconds) + 16, y(last.hold6s.estimate) + 5, `both ${pct(last.hold6s.estimate)}`, { size: 16 }),
    ]);
}

// ------------------------------------------------------------------ the replay on two real pools
{
  const L = 250, R = 770, w = (v: number) => ((R - L) * v) / 0.8, body: string[] = [];
  const said: string[] = [];
  pools.forEach(([name, p], i) => {
    const top = 108 + i * 152, r = p.recoveredOpenedOnBase, usd = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)} million` : `$${Math.round(n).toLocaleString("en-US")}`);
    body.push(text(28, top, `${name} pool`, { weight: 700 }), text(L, top, `${usd(p.volumeUsd)} traded in the week`, { size: 16, fill: SOFT }));
    ([["No hold", r.withoutHold2s, PLAIN], ["Hold, clock corrected", r.withHold2sClockPlus1s, OURS], ["Hold, as planned", r.withHold2s, OURS]] as [string, any, string][]).forEach(([label, v, fill], j) => {
      const y = top + 14 + j * 34, mid = y + 12;
      body.push(text(28, y + 18, label, { size: 16 }), bar(L, y, w(v.estimate), 24, fill),
        line(L + w(v.lo), mid, L + w(v.hi), mid, INK, 2), line(L + w(v.lo), mid - 5, L + w(v.lo), mid + 5, INK, 2), line(L + w(v.hi), mid - 5, L + w(v.hi), mid + 5, INK, 2),
        text(L + w(Math.max(v.hi, v.estimate)) + 12, y + 18, `${(100 * v.estimate).toFixed(1)}%`, { weight: 700 }));
      said.push(`${name} ${label}: ${(100 * v.estimate).toFixed(1)}%`);
    });
  });
  save("replay", 386, "Recovered loss on two real pools", said.join("; "), [
    text(28, 40, "What LPs get back, on a week of real trades", { size: 22, weight: 700 }),
    text(28, 66, "Share of the loss from Base price moves. White lines: 95% intervals. Loop of 2 s", { size: 16, fill: SOFT }), ...body, ...pools.map((_, i) => line(L, 118 + i * 152, L, 222 + i * 152, SOFT))]);
}

// ------------------------------------------------------------------ what the bot kept, loop by loop
{
  const L = 290, R = 770, x = (v: number) => L + (R - L) * v;
  const prepared = live.filter((r: any) => r.bot.kind === "prepared"), slow = live.filter((r: any) => r.bot.kind !== "prepared");
  const of = (rs: any[], k: string) => rs.map((r) => Number(r.bot[k]) / Number(r.control.profit));
  const rows: [string, string, number[], string][] = [
    ["Plain pool", "the same bot, the same move", [1], PLAIN],
    ["Our pool, hold still open", "paid 0.30%, not yet charged", of(prepared, "profitBeforeLateFee"), OURS],
    ["Our pool, fast bot", `${prepared.length} loops, trades before the price`, of(prepared, "profit"), OURS],
    ["Our pool, slower bot", `${slow.length} loops, trades after the price`, of(slow, "profit"), OURS],
  ];
  save("bot", 350, "What the bot keeps", rows.map(([n, , v]) => `${n}: median ${pct(percentile(v, 50))}`).join("; "), [
    text(28, 40, `The bot wins the race and keeps ${pct(percentile(of(prepared, "profit"), 50))}`, { size: 22, weight: 700 }),
    text(28, 66, "Bot's profit compared with a plain pool. Bar: median. One dot is one live loop", { size: 16, fill: SOFT }),
    ...rows.flatMap(([n, sub, v, fill], i) => {
      const y = 92 + i * 62, m = percentile(v, 50), dots = v.length > 1 ? v : [];
      return [text(28, y + 18, n, { weight: 700 }), text(28, y + 40, sub, { size: 15, fill: SOFT }), bar(L, y + 4, x(m) - L, 24, fill),
        ...dots.map((d) => `<circle cx="${x(d).toFixed(1)}" cy="${y + 38}" r="4" fill="${INK}" opacity="0.6"/>`),
        text(x(m) + 12, y + 23, pct(m), { weight: 700 })];
    }),
    line(L, 90, L, 326, SOFT),
  ]);
}
