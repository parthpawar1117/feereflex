// Draws the page from window.DATA (site/data.js, generated from the result files).
const { loops, curve, studies } = window.DATA;
const $ = (id) => document.getElementById(id);
const pct = (x, d = 1) => `${(100 * x).toFixed(d)}%`;
const money = (x) => "$" + x.toLocaleString("en-US", { maximumFractionDigits: x < 100 ? 2 : 0, minimumFractionDigits: x < 100 ? 2 : 0 });
const svg = (tag, attrs, text) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};

// ---------- loop replay ----------
const EXPLORER = { base: "https://sepolia.basescan.org/tx/", lasna: "https://lasna.reactscan.net/tx/", uni: "https://sepolia.uniscan.xyz/tx/" };
const POOLS = [
  { key: "guarded", name: "Pool with FeeReflex", color: "var(--guarded)" },
  { key: "control", name: "Plain pool", color: "var(--plain)" },
];
const MAX_TAKEN = Math.max(...loops.map((l) => l.control.traderProfit));
const SPEED = 2; // the replay runs at twice real speed
const END_S = Math.max(...loops.map((l) => l.control.atS)) + 1;
const x = (s) => 20 + (s / END_S) * 720;
let frame = 0;
let current = loops[2]; // the loop in our submission

for (const l of loops) {
  $("loop").append(new Option(`${l.id}: price ${l.direction}, first trade after ${Math.min(l.guarded.atS, l.control.atS)} s`, l.id));
}
$("loop").value = current.id;

const events = (l) => [
  { s: 0, text: "The price moves on Base. Both Unichain pools still offer the old price." },
  { s: l.callbackS, text: `${l.callbackS} s: Reactive delivers the new price to the FeeReflex pool. Trades that use the old price now cost more.` },
  { s: l.guarded.atS, text: `${l.guarded.atS} s: the bot trades the FeeReflex pool and pays a ${l.guarded.feePct.toFixed(2)}% fee.` },
  { s: l.control.atS, text: `${l.control.atS} s: the bot trades the plain pool and pays its usual ${l.control.feePct.toFixed(2)}% fee.` },
];

function drawTrack(l, now) {
  const t = $("track");
  t.replaceChildren();
  t.append(svg("line", { x1: x(0), x2: x(END_S), y1: 75, y2: 75, class: "axis" }));
  for (let s = 0; s <= END_S; s += 5) t.append(svg("text", { x: x(s), y: 166, class: "muted", "text-anchor": s ? "middle" : "start" }, `${s} s`));
  if (now > 0) t.append(svg("line", { x1: x(0), x2: x(Math.min(now, END_S)), y1: 75, y2: 75, stroke: "var(--muted)", "stroke-width": 2 }));
  // One row per label, because events can be in the same second. On each side the later event sits
  // closer to the line, so no connector crosses a label.
  const marks = [
    { s: 0, label: "Base moves", y: 22, color: "var(--muted)" },
    { s: l.callbackS, label: "Warning arrives", y: 134, color: "var(--text)" },
    { s: l.guarded.atS, label: "FeeReflex trade", y: 48, color: "var(--guarded)" },
    { s: l.control.atS, label: "Plain trade", y: 108, color: "var(--plain)" },
  ];
  for (const m of marks) {
    if (m.s > now) continue;
    const late = m.s > END_S - 3;
    t.append(svg("line", { x1: x(m.s), x2: x(m.s), y1: 75, y2: m.y > 75 ? m.y - 14 : m.y + 6, stroke: "var(--muted)" }));
    t.append(svg("circle", { cx: x(m.s), cy: 75, r: 7, fill: m.color, stroke: "var(--surface)", "stroke-width": 2 }));
    t.append(svg("text", { x: x(m.s) + (late ? 7 : -7), y: m.y, "text-anchor": late ? "end" : "start" }, m.label));
  }
}

function drawBars(l, now) {
  $("bars").replaceChildren();
  const head = document.createElement("p");
  head.className = "key";
  head.textContent = "What the bot took from each pool, in test tokens, including its follow-up trades";
  $("bars").append(head);
  for (const p of POOLS) {
    const r = l[p.key];
    const done = now >= r.atS;
    const taken = Math.max(0, r.traderProfit);
    const row = document.createElement("div");
    row.className = "bar-row";
    row.innerHTML = `<div class="bar-label"><span><span class="swatch"></span>${p.name}</span><b></b></div><div class="bar"><i></i></div>`;
    row.querySelector(".swatch").style.background = p.color;
    row.querySelector("b").textContent = !done ? "not traded yet" : r.traderProfit < 0 ? `0 (the bot lost ${(-r.traderProfit).toFixed(2)})` : taken.toFixed(2);
    const fill = row.querySelector("i");
    fill.style.background = p.color;
    fill.style.width = done ? `${(100 * taken) / MAX_TAKEN}%` : "0";
    $("bars").append(row);
  }
}

function show(l, now) {
  drawTrack(l, now);
  const step = events(l).filter((e) => e.s <= now).sort((a, b) => a.s - b.s).at(-1);
  const g = Math.max(0, l.guarded.traderProfit);
  const finished = now >= END_S;
  const text = finished
    ? l.guarded.traderProfit < 0
      ? `Result: the bot didn't expect the higher fee and lost ${(-l.guarded.traderProfit).toFixed(2)} on the FeeReflex pool. It took ${l.control.traderProfit.toFixed(2)} from the plain pool. A bot that checks the fee first would trade less instead.`
      : `Result: the bot took ${g.toFixed(2)} from the FeeReflex pool and ${l.control.traderProfit.toFixed(2)} from the plain pool, so FeeReflex avoided ${pct(1 - g / l.control.traderProfit, 0)} of the loss.`
    : step.text;
  if ($("status").textContent !== text) {
    $("status").textContent = text;
    drawBars(l, now);
  }
}

function select(l) {
  cancelAnimationFrame(frame);
  current = l;
  $("play").textContent = "Play";
  $("track-desc").textContent = events(l).map((e) => e.text).join(" ");
  const steps = [
    ["Price moves on Base Sepolia", EXPLORER.base, l.tx.base],
    ["Reactive contract reacts on Lasna", EXPLORER.lasna, l.tx.lasna],
    ["Warning arrives on Unichain Sepolia", EXPLORER.uni, l.tx.callback],
    [`Bot trades the FeeReflex pool at ${l.guarded.feePct.toFixed(2)}%`, EXPLORER.uni, l.guarded.tx],
    [`Bot trades the plain pool at ${l.control.feePct.toFixed(2)}%`, EXPLORER.uni, l.control.tx],
  ];
  $("txs").replaceChildren(...steps.map(([label, url, tx]) => {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = url + tx;
    a.textContent = `${tx.slice(0, 12)}…${tx.slice(-6)}`;
    li.append(`${label}: `, a);
    return li;
  }));
  $("status").textContent = "";
  show(l, END_S);
}

function play() {
  cancelAnimationFrame(frame);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return show(current, END_S);
  const start = performance.now();
  $("play").textContent = "Restart";
  const tick = (t) => {
    const now = Math.max(0, ((t - start) / 1000) * SPEED);
    show(current, Math.min(now, END_S));
    if (now < END_S) frame = requestAnimationFrame(tick);
    else $("play").textContent = "Play again";
  };
  frame = requestAnimationFrame(tick);
}
$("loop").addEventListener("change", (e) => select(loops.find((l) => l.id === Number(e.target.value))));
$("play").addEventListener("click", play);
select(current);

// ---------- value of speed ----------
const cx = (ms) => 56 + (ms / 4000) * 680;
const cy = (v) => 270 - v * 240;
const c = $("curve");
for (const v of [0, 0.25, 0.5, 0.75, 1]) {
  c.append(svg("line", { x1: 56, x2: 736, y1: cy(v), y2: cy(v), class: "axis" }));
  c.append(svg("text", { x: 46, y: cy(v) + 5, class: "muted", "text-anchor": "end" }, pct(v, 0)));
}
for (const s of [0, 1, 2, 3, 4]) c.append(svg("text", { x: cx(s * 1000), y: 296, class: "muted", "text-anchor": "middle" }, `${s} s`));
const path = (pts) => pts.map(([a, b], i) => `${i ? "L" : "M"}${a} ${b}`).join(" ");
c.append(svg("path", {
  d: path([...curve.map((p) => [cx(p.latencyMs), cy(p.hi)]), ...[...curve].reverse().map((p) => [cx(p.latencyMs), cy(p.lo)])]) + "Z",
  fill: "var(--guarded)", opacity: 0.14,
}));
c.append(svg("path", { d: path(curve.map((p) => [cx(p.latencyMs), cy(p.estimate)])), fill: "none", stroke: "var(--guarded)", "stroke-width": 2, "stroke-linejoin": "round" }));
const LABELS = { 0: "no delay", 400: "0.4 s", 2000: "our loop, 2 s" };
for (const p of curve) {
  c.append(svg("circle", { cx: cx(p.latencyMs), cy: cy(p.estimate), r: p.latencyMs === 2000 ? 7 : 4.5, fill: "var(--guarded)", stroke: "var(--surface)", "stroke-width": 2 }));
  if (p.latencyMs in LABELS) c.append(svg("text", { x: cx(p.latencyMs) + 12, y: cy(p.estimate) - 12 }, `${pct(p.estimate, p.estimate < 0.1 ? 1 : 0)} (${LABELS[p.latencyMs]})`));
}
const cross = svg("line", { y1: cy(1), y2: cy(0), stroke: "var(--muted)", visibility: "hidden" });
c.append(cross);
c.addEventListener("pointermove", (e) => {
  const box = c.getBoundingClientRect();
  const at = ((e.clientX - box.left) / box.width) * 760;
  const p = curve.reduce((a, b) => (Math.abs(cx(b.latencyMs) - at) < Math.abs(cx(a.latencyMs) - at) ? b : a));
  cross.setAttribute("x1", cx(p.latencyMs));
  cross.setAttribute("x2", cx(p.latencyMs));
  cross.setAttribute("visibility", "visible");
  const tip = $("tip");
  tip.hidden = false;
  tip.textContent = `${p.latencyMs / 1000} s delay: ${pct(p.estimate)} recovered (${pct(p.lo)} to ${pct(p.hi)})`;
  const left = (cx(p.latencyMs) / 760) * box.width + 10;
  tip.style.left = `${Math.max(0, Math.min(left, box.width - tip.offsetWidth))}px`;
  tip.style.top = "0";
});
c.addEventListener("pointerleave", () => { $("tip").hidden = true; cross.setAttribute("visibility", "hidden"); });

const table = (el, head, rows) => {
  const tr = (cells, tag) => `<tr>${cells.map((v) => `<${tag}${tag === "th" ? ' scope="col"' : ""}>${v}</${tag}>`).join("")}</tr>`;
  el.innerHTML = `<thead>${tr(head, "th")}</thead><tbody>${rows.map((r) => tr(r, "td")).join("")}</tbody>`;
};
table($("curve-table"), ["Delay", "Recovered", "95% interval"], curve.map((p) => [`${p.latencyMs / 1000} s`, pct(p.estimate), `${pct(p.lo)} to ${pct(p.hi)}`]));
table($("studies"), ["Real pool on Unichain", "Volume in the week", "Loss from Base moves", "Median time until a bot traded", "Loss arriving later than 2 s"],
  studies.map((s) => [s.pool, money(s.volumeUsd), money(s.lossUsd), `${s.medianMs / 1000} s`, `<strong>${pct(s.late.estimate)}</strong> (${pct(s.late.lo)} to ${pct(s.late.hi)})`]));
