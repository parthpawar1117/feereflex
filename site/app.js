// Draws the page from window.DATA (site/data.js, generated from the result files).
const { loops, latency, speed, pools, totals, holdS } = window.DATA;
const $ = (id) => document.getElementById(id);
const pct = (x, d = 0) => `${(100 * x).toFixed(d)}%`;
const sec = (ms) => `${(ms / 1000).toFixed(1)} s`;
const money = (x) => "$" + x.toLocaleString("en-US", { maximumFractionDigits: x < 1000 ? 2 : 0, minimumFractionDigits: x < 1000 ? 2 : 0 });
const svg = (tag, attrs, text) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};

$("facts").innerHTML = [
  [sec(latency.p50), `median full loop, ${latency.delivered} of ${latency.sent} delivered`],
  [`${totals.charged} of ${totals.early}`, "early bots charged in live tests"],
  [pct(pools[0].corrected.estimate), "of the loss from Base moves recovered in a replay of real trades"],
].map(([n, t]) => `<div><dt>${t}</dt><dd>${n}</dd></div>`).join("");

// ---------- replay of a run ----------
const EXPLORER = { base: "https://sepolia.basescan.org/tx/", lasna: "https://lasna.reactscan.net/tx/", uni: "https://sepolia.uniscan.xyz/tx/" };
const START = -2.2;
const END = Math.max(...loops.map((l) => l.endS)) + 1;
const x = (s) => 20 + ((s - START) / (END - START)) * 720;
const at = (s) => `${s < 0 ? "−" : ""}${Math.abs(s).toFixed(1)} s`;
let frame = 0;
let current = loops[4];

for (const l of loops) $("loop").append(new Option(`${l.id}: warning after ${l.warningS.toFixed(1)} s${l.traderRefunded ? "" : " (the trader was unlucky)"}`, l.id));
$("loop").value = current.id;

const events = (l) => [
  { s: l.traderS, label: "Trader swaps", y: 22, color: "var(--muted)", text: `${at(l.traderS)}: an ordinary trader swaps on the FeeReflex pool. 0.10% of the swap stays in the pool for now.` },
  { s: 0, label: "Base moves", y: 152, color: "var(--muted)", text: "0 s: the price moves on Base. Both Unichain pools still offer the old price." },
  { s: l.botS, label: "Bot trades", y: 50, color: "var(--plain)", text: `${at(l.botS)}: the bot buys at the old price on both pools and pays ${l.feePct.toFixed(2)}%. No warning has arrived yet.` },
  { s: l.warningS, label: "Warning arrives", y: 126, color: "var(--text)", text: `${at(l.warningS)}: Reactive delivers the Base price to the FeeReflex pool. The bot has already traded, but its 0.10% is still here.` },
  { s: l.endS, label: "Hold ends", y: 50, color: "var(--guarded)", text: `${at(l.endS)}: the 6 seconds are over. The hook compares the trade with the Base price and takes the bot's 0.10% for the pool's funders.` },
];

function drawTrack(l, now) {
  const t = $("track");
  t.replaceChildren();
  const heldTo = Math.min(now, l.endS);
  if (heldTo > l.botS) t.append(svg("rect", { x: x(l.botS), y: 80, width: x(heldTo) - x(l.botS), height: 18, rx: 4, fill: "var(--guarded)", opacity: 0.2 }));
  t.append(svg("line", { x1: x(START), x2: x(END), y1: 89, y2: 89, class: "axis" }));
  for (let s = -2; s <= END; s += 2) t.append(svg("text", { x: x(s), y: 192, class: "muted", "text-anchor": "middle" }, `${s < 0 ? "−" : ""}${Math.abs(s)} s`));
  if (now > l.endS - 2.2) t.append(svg("text", { x: (x(l.botS) + x(l.endS)) / 2 + 40, y: 70, class: "muted", "text-anchor": "middle" }, "0.10% of the bot's trade is held"));
  for (const m of events(l)) {
    if (m.s > now) continue;
    t.append(svg("line", { x1: x(m.s), x2: x(m.s), y1: 89, y2: m.y > 89 ? m.y - 14 : m.y + 6, stroke: "var(--muted)" }));
    t.append(svg("circle", { cx: x(m.s), cy: 89, r: 7, fill: m.color, stroke: "var(--surface)", "stroke-width": 2 }));
    t.append(svg("text", { x: x(m.s) - 7, y: m.y, "text-anchor": m.label === "Hold ends" ? "middle" : "start" }, m.label));
  }
}

function drawBars(l, now) {
  const traded = now >= l.botS;
  const settled = now >= l.endS;
  const rows = [
    ["Plain pool", "var(--plain)", traded ? l.plain : null],
    ["Pool with FeeReflex", "var(--guarded)", traded ? (settled ? l.ours : l.before) : null],
  ];
  if (!$("bars").children.length) {
    $("bars").innerHTML = '<p class="key">What the bot takes from each pool, in test dollars</p>' + rows.map(([name, color]) =>
      `<div class="bar-row"><div class="bar-label"><span><span class="swatch" style="background:${color}"></span>${name}</span><b></b></div><div class="bar"><i style="background:${color}"></i></div></div>`).join("");
  }
  [...$("bars").querySelectorAll(".bar-row")].forEach((row, i) => {
    const v = rows[i][2];
    row.querySelector("b").textContent = v == null ? "not traded yet" : v.toFixed(3);
    row.querySelector("i").style.width = v == null ? "0" : `${(100 * v) / l.plain}%`;
  });
}

function show(l, now) {
  drawTrack(l, now);
  const result = `Result: the bot took ${l.ours.toFixed(3)} from the FeeReflex pool and ${l.plain.toFixed(3)} from the plain pool, so it kept ${pct(l.ours / l.plain)}. ${l.traderRefunded ? "The ordinary trader got the whole 0.10% back." : "The ordinary trader lost the 0.10% too. They swapped less than a second before the move, and Unichain's clock isn't exact enough to tell them from a fast bot."}${l.startGapPct > 0.1 ? ` This run started with the pools already ${l.startGapPct.toFixed(2)}% apart, left over from an earlier test, so the bot made more than usual.` : ""}`;
  const text = now >= END ? result : (events(l).filter((e) => e.s <= now).sort((a, b) => a.s - b.s).at(-1)?.text ?? "");
  if ($("status").textContent !== text) $("status").textContent = text;
  drawBars(l, now);
}

function select(l) {
  cancelAnimationFrame(frame);
  current = l;
  $("play").textContent = "Play";
  $("track-desc").textContent = events(l).map((e) => e.text).join(" ");
  const steps = [
    ["An ordinary trader swaps on our pool", "uni", l.tx.trader],
    ["The price moves on Base Sepolia", "base", l.tx.base],
    [`The bot trades our pool and pays ${l.feePct.toFixed(2)}%`, "uni", l.tx.bot],
    ["The bot trades the plain pool", "uni", l.tx.control],
    ["Our reactive contract decides on Lasna", "lasna", l.tx.lasna],
    ["Reactive delivers the price to our hook", "uni", l.tx.warning],
    ["The bot's held share is taken", "uni", l.tx.settle],
  ];
  $("txs").replaceChildren(...steps.map(([label, chain, tx]) => {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = EXPLORER[chain] + tx;
    a.textContent = `${tx.slice(0, 12)}…${tx.slice(-6)}`;
    li.append(`${label}: `, a);
    return li;
  }));
  show(l, END);
}

function play() {
  cancelAnimationFrame(frame);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return show(current, END);
  const start = performance.now();
  $("play").textContent = "Restart";
  // Real speed until just after the warning, where people need time to read. Then faster until the hold ends.
  const slowEnd = current.warningS + 1;
  const tick = (t) => {
    const real = Math.max(0, (t - start) / 1000) * 0.6 + START;
    const now = real < slowEnd ? real : slowEnd + (real - slowEnd) * 3;
    show(current, Math.min(now, END));
    if (now < END) frame = requestAnimationFrame(tick);
    else $("play").textContent = "Play again";
  };
  frame = requestAnimationFrame(tick);
}
$("loop").addEventListener("change", (e) => select(loops.find((l) => l.id === Number(e.target.value))));
$("play").addEventListener("click", play);
select(current);

// ---------- latency ----------
const latencyText = `${latency.delivered} of ${latency.sent} warnings arrived. The median was ${sec(latency.p50)}, 95% took at most ${sec(latency.p95)}, and the slowest took ${sec(latency.max)}.`;
$("latency-text").textContent = `${latencyText} We time every step on one clock and watch Unichain's pending block. Block timestamps move in steps of 1 s and make the loop look faster than it is.`;
$("dots-desc").textContent = `${latencyText} All of them are below the 6 second limit.`;
{
  const d = $("dots");
  const dx = (ms) => 20 + (ms / 8000) * 720;
  d.append(svg("rect", { x: dx(holdS * 1000), y: 20, width: dx(8000) - dx(holdS * 1000), height: 140, fill: "var(--plain)", opacity: 0.13 }));
  d.append(svg("line", { x1: dx(holdS * 1000), x2: dx(holdS * 1000), y1: 20, y2: 160, stroke: "var(--plain)", "stroke-width": 2 }));
  d.append(svg("text", { x: dx(holdS * 1000) + 10, y: 42 }, "too late:"));
  d.append(svg("text", { x: dx(holdS * 1000) + 10, y: 62 }, "the hold is over"));
  d.append(svg("line", { x1: dx(0), x2: dx(8000), y1: 160, y2: 160, class: "axis" }));
  for (let s = 0; s <= 8; s++) d.append(svg("text", { x: dx(s * 1000), y: 186, class: "muted", "text-anchor": "middle" }, `${s} s`));
  const column = {};
  for (const ms of [...latency.samples].sort((a, b) => a - b)) {
    const bin = Math.floor(ms / 130);
    column[bin] = (column[bin] ?? 0) + 1;
    d.append(svg("circle", { cx: dx((bin + 0.5) * 130), cy: 164 - column[bin] * 12, r: 5, fill: "var(--guarded)" }));
  }
  d.append(svg("line", { x1: dx(latency.p50), x2: dx(latency.p50), y1: 30, y2: 160, stroke: "var(--text)", "stroke-dasharray": "4 4" }));
  d.append(svg("text", { x: dx(latency.p50) + 8, y: 36 }, `median ${sec(latency.p50)}`));
}

// ---------- why it has to be fast ----------
const SERIES = [
  { key: "hold6s", name: "With our 0.10% hold", color: "var(--guarded)" },
  { key: "noHold", name: "Same fee without the hold", color: "var(--plain)" },
];
$("legend").innerHTML = SERIES.map((s) => `<span><span class="swatch" style="background:${s.color}"></span>${s.name}</span>`).join("");
const cx = (s) => 56 + (s / 10) * 680;
const cy = (v) => 280 - v * 250;
const c = $("curve");
for (const v of [0, 0.25, 0.5, 0.75, 1]) {
  c.append(svg("line", { x1: 56, x2: 736, y1: cy(v), y2: cy(v), class: "axis" }));
  c.append(svg("text", { x: 46, y: cy(v) + 5, class: "muted", "text-anchor": "end" }, pct(v)));
}
for (const s of [0, 2, 4, 6, 8, 10]) c.append(svg("text", { x: cx(s), y: 304, class: "muted", "text-anchor": "middle" }, `${s} s`));
c.append(svg("text", { x: 396, y: 326, class: "muted", "text-anchor": "middle" }, "time for the full loop"));
c.append(svg("rect", { x: cx(Math.min(...latency.samples) / 1000), y: cy(1), width: cx(latency.max / 1000) - cx(Math.min(...latency.samples) / 1000), height: 250, fill: "var(--text)", opacity: 0.07 }));
c.append(svg("text", { x: cx((Math.min(...latency.samples) + latency.max) / 2000), y: cy(1) + 20, "text-anchor": "middle" }, "our measured loops"));
const path = (pts) => pts.map(([a, b], i) => `${i ? "L" : "M"}${a} ${b}`).join(" ");
for (const s of SERIES) {
  c.append(svg("path", { d: path([...speed.map((p) => [cx(p.loopSeconds), cy(p[s.key].hi)]), ...[...speed].reverse().map((p) => [cx(p.loopSeconds), cy(p[s.key].lo)])]) + "Z", fill: s.color, opacity: 0.14 }));
  c.append(svg("path", { d: path(speed.map((p) => [cx(p.loopSeconds), cy(p[s.key].estimate)])), fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round" }));
  for (const p of speed) c.append(svg("circle", { cx: cx(p.loopSeconds), cy: cy(p[s.key].estimate), r: 4.5, fill: s.color, stroke: "var(--surface)", "stroke-width": 2 }));
}
const point = (s) => speed.find((p) => p.loopSeconds === s);
c.append(svg("text", { x: cx(6) + 10, y: cy(point(6).hold6s.estimate) - 8 }, `${pct(point(6).hold6s.estimate)} at 6 s`));
c.append(svg("text", { x: cx(8) + 8, y: cy(point(8).hold6s.estimate) - 14 }, `${pct(point(8).hold6s.estimate)} at 8 s`));
c.append(svg("text", { x: cx(2) + 10, y: cy(point(2).noHold.estimate) - 12 }, `${pct(point(2).noHold.estimate)} at 2 s`));
const cross = svg("line", { y1: cy(1), y2: cy(0), stroke: "var(--muted)", visibility: "hidden" });
c.append(cross);
c.addEventListener("pointermove", (e) => {
  const box = c.getBoundingClientRect();
  const pos = ((e.clientX - box.left) / box.width) * 760;
  const p = speed.reduce((a, b) => (Math.abs(cx(b.loopSeconds) - pos) < Math.abs(cx(a.loopSeconds) - pos) ? b : a));
  cross.setAttribute("x1", cx(p.loopSeconds));
  cross.setAttribute("x2", cx(p.loopSeconds));
  cross.setAttribute("visibility", "visible");
  const tip = $("tip");
  tip.hidden = false;
  tip.textContent = `${p.loopSeconds} s loop: ${pct(p.hold6s.estimate)} with the hold, ${pct(p.noHold.estimate)} without`;
  const left = (cx(p.loopSeconds) / 760) * box.width + 10;
  tip.style.left = `${Math.max(0, Math.min(left, box.width - tip.offsetWidth))}px`;
  tip.style.top = "0";
});
c.addEventListener("pointerleave", () => { $("tip").hidden = true; cross.setAttribute("visibility", "hidden"); });

const table = (el, head, rows) => {
  const tr = (cells, tag) => `<tr>${cells.map((v) => `<${tag}${tag === "th" ? ' scope="col"' : ""}>${v}</${tag}>`).join("")}</tr>`;
  el.innerHTML = `<thead>${tr(head, "th")}</thead><tbody>${rows.map((r) => tr(r, "td")).join("")}</tbody>`;
};
const range = (s) => `${pct(s.estimate, 1)} (${pct(s.lo, 1)} to ${pct(s.hi, 1)})`;
table($("curve-table"), ["Full loop", "With the hold", "Without the hold"], speed.map((p) => [`${p.loopSeconds} s`, range(p.hold6s), range(p.noHold)]));
table($("pools"), ["Real pool on Unichain, 2 s loop", "Loss from Base moves in the week", "Recovered without the hold", "Recovered with the hold (planned)", "With the clock corrected", "Other trades fully refunded"],
  pools.map((p) => [p.pool, `${money(p.lossUsd)} on ${money(p.volumeUsd)} of volume`, range(p.without), `<strong>${range(p.planned)}</strong>`, range(p.corrected), pct(p.refunded, 1)]));

$("limits").innerHTML = [
  `<strong>Works:</strong> in ${totals.early} of ${totals.loops} live runs the bot's trade came before the warning. The hook took its whole held share every time.`,
  `<strong>Works:</strong> ${latency.delivered} of ${latency.sent} timed warnings arrived, with no server or bot of ours between the chains.`,
  `<strong>Costs something:</strong> traders get 0.10% of each swap about 6 seconds later, and a swap uses about 100,000 more gas.`,
  `<strong>Not perfect:</strong> ${totals.refunded} of ${totals.loops} ordinary traders got everything back. The other one swapped less than a second before the move, and the hook couldn't tell them from a bot.`,
  "<strong>Small moves only:</strong> the hold is 0.10%, so a bot that uses a very large price move still keeps most of its profit.",
  "<strong>Not proven:</strong> the replay keeps past trades as they were. Real bots would change what they do.",
  "The contracts run on testnets and haven't been audited. Holding back part of a swap is an idea from <a href=\"https://github.com/danelerr/hikae\">Hikae</a>, another entry in this track, which holds 1%.",
].map((t) => `<li>${t}</li>`).join("");
