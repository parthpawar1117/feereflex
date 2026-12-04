// Fills the page from window.DATA (site/data.js, generated from the result files) and drives the scene.
const { loops, latency, speed, pools, totals, holdS, contracts } = window.DATA;
const $ = (id) => document.getElementById(id);
const pct = (x, d = 0) => `${(100 * x).toFixed(d)}%`;
const sec = (ms) => `${(ms / 1000).toFixed(1)} s`;
const money = (x) => "$" + x.toLocaleString("en-US", { maximumFractionDigits: x < 1000 ? 2 : 0, minimumFractionDigits: x < 1000 ? 2 : 0 });
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const still = matchMedia("(prefers-reduced-motion: reduce)");
const scene = window.Scene;
document.documentElement.classList.add("js");
if (!scene) document.documentElement.classList.add("no-gl");

// ---------- the race ----------
const EXPLORER = { base: "https://sepolia.basescan.org/tx/", lasna: "https://lasna.reactscan.net/tx/", uni: "https://sepolia.uniscan.xyz/tx/" };
let run = loops[4];
const startOf = (l) => l.traderS - 0.3;
const endOf = (l) => l.endS + 1.6;
const turnOf = (l) => l.warningS + 0.9;
// The first part of the scroll covers the first seconds, where almost everything happens.
const FIRST = 0.64;
const timeAt = (l, p) => (p < FIRST ? startOf(l) + (p / FIRST) * (turnOf(l) - startOf(l)) : turnOf(l) + ((p - FIRST) / (1 - FIRST)) * (endOf(l) - turnOf(l)));
const railAt = (l, s) => (s < turnOf(l) ? (FIRST * (s - startOf(l))) / (turnOf(l) - startOf(l)) : FIRST + ((1 - FIRST) * (s - turnOf(l))) / (endOf(l) - turnOf(l)));

const result = (l) => `It took ${l.ours.toFixed(3)} from our pool and ${l.plain.toFixed(3)} from the plain one. ${l.traderRefunded
  ? "The ordinary trader got the whole 0.10% back."
  : "The ordinary trader lost the 0.10% too. They swapped less than a second before the move, and Unichain's clock isn't exact enough to tell them from a fast bot."}${l.startGapPct > 0.1
  ? ` This run started with the pools already ${l.startGapPct.toFixed(2)}% apart, left over from an earlier test, so the bot made more than usual.` : ""}`;
const eventsOf = (l) => [
  { s: l.traderS, short: "Trader swaps", title: "An ordinary trader swaps", text: "0.10% of the swap stays in our pool for now." },
  { s: 0, short: "Base moves", title: "The price moves on Base", text: "Both Unichain pools still offer the old price. The new one is on its way through Reactive." },
  { s: l.botS, short: "Bot trades", title: "The bot wins the race", text: `It buys at the old price on both pools and pays ${l.feePct.toFixed(2)}%. The new price hasn't arrived yet.` },
  { s: l.warningS, short: "Price arrives", title: "Reactive delivers the Base price", text: "The bot has already traded, but its 0.10% is still here." },
  { s: l.endS, short: "Hold ends", title: "The bot pays", text: `The ${holdS} seconds are over. The hook sees that the bot used an old price and takes its 0.10% for the pool's funders.` },
  { s: l.endS + 0.9, title: `The bot kept ${pct(l.ours / l.plain)}`, text: result(l) },
];

for (const l of loops) $("loop").append(new Option(`Run ${l.id}, ${l.warningS.toFixed(1)} s loop${l.traderRefunded ? "" : ", unlucky trader"}`, l.id));
$("takes").innerHTML = `<p>What the bot takes, in test dollars</p>${[["Plain pool", "--hot"], ["Our pool", "--ice"]]
  .map(([name, color]) => `<div class="take" style="--c:var(${color})"><div><span>${name}</span><b></b></div><i></i></div>`).join("")}`;
const takes = [...$("takes").querySelectorAll(".take")];
const [eventTitle, eventText] = $("event").children;
let events = [];
let shown = null;

function select(l) {
  run = l;
  shown = null;
  events = eventsOf(l);
  $("loop").value = l.id;
  $("race-desc").textContent = events.map((e) => `${e.s.toFixed(1)} s: ${e.title}. ${e.text}`).join(" ");
  $("rail").innerHTML = `<i class="held"></i><i></i>${events.filter((e) => e.short).map((e) => `<span data-s="${e.s}" style="left:${100 * railAt(l, e.s)}%">${e.short}</span>`).join("")}`;
  const steps = [
    ["Unichain Sepolia", "An ordinary trader swaps on our pool", "uni", l.tx.trader],
    ["Base Sepolia", "The price moves", "base", l.tx.base],
    ["Unichain Sepolia", `The bot trades our pool and pays ${l.feePct.toFixed(2)}%`, "uni", l.tx.bot],
    ["Unichain Sepolia", "The bot trades the plain pool", "uni", l.tx.control],
    ["Reactive Lasna", "Our contract decides to send the price", "lasna", l.tx.lasna],
    ["Unichain Sepolia", "Reactive delivers it to our hook", "uni", l.tx.warning],
    ["Unichain Sepolia", "The bot's held share is taken", "uni", l.tx.settle],
  ];
  $("txs").innerHTML = steps.map(([chain, label, key, tx]) => `<li><b>${chain}</b><span>${label}</span><a href="${EXPLORER[key]}${tx}">${short(tx)}</a></li>`).join("");
}

function showRace(now) {
  const i = Math.max(0, events.findLastIndex((e) => e.s <= now));
  const tenth = Math.round(now * 10) / 10;
  if (shown !== `${i} ${tenth}`) {
    shown = `${i} ${tenth}`;
    $("clock").innerHTML = `${tenth < 0 ? "−" : "+"}${Math.abs(tenth).toFixed(1)}<small>s</small>`;
    if (eventTitle.textContent !== events[i].title) {
      eventTitle.textContent = events[i].title;
      eventText.textContent = events[i].text;
    }
    const values = now < run.botS ? [null, null] : [run.plain, now >= run.endS ? run.ours : run.before];
    takes.forEach((row, k) => {
      row.querySelector("b").textContent = values[k] == null ? "not traded yet" : values[k].toFixed(3);
      row.querySelector("i").style.transform = `scaleX(${values[k] == null ? 0 : values[k] / run.plain})`;
    });
    for (const s of $("rail").querySelectorAll("span")) s.classList.toggle("on", Number(s.dataset.s) <= now);
  }
  const [held, done] = $("rail").children;
  const from = railAt(run, run.botS);
  done.style.transform = `scaleX(${clamp(railAt(run, now))})`;
  held.style.transform = `translateX(${100 * from}%) scaleX(${clamp(railAt(run, Math.min(now, run.endS)) - from)})`;
}

// Narrow screens have no room for the labels of the two other chains.
const LABELS = [
  [$("at-base"), (t) => scene.wide() && t > -0.6 && t < run.warningS, () => [1.75, 1.45, -0.8]],
  [$("at-omni"), (t) => scene.wide() && t > 0.1 && t < run.warningS, () => [0.51, 1.36, 0.05], "left"],
  [$("at-pool"), (t) => t < run.botS - 0.1 || t > run.endS + 0.5, () => [0, -0.42, 0]],
  [$("at-share"), (t) => t > run.botS + 0.3 && t < run.endS + 0.2, (t) => {
    const a = clamp((t - run.botS) / holdS) * Math.PI * 2;
    return [Math.sin(a) * 1.16, Math.cos(a) * 1.16, 0];
  }],
];
function showLabels(t, visible) {
  for (const [el, when, at, side] of LABELS) {
    const on = Boolean(visible && scene && when(t));
    if (on !== el.shown) el.style.opacity = on ? 1 : 0;
    el.shown = on;
    if (!on) continue;
    el.w ||= el.offsetWidth;
    const [x, y] = scene.project(at(t));
    const left = side === "left" ? x - el.w - 16 : x + 16;
    el.style.transform = `translate(${clamp(left, 8, innerWidth - el.w - 28)}px, ${y - 38}px)`;
  }
}

// Play moves the page through the pinned section, so playing and scrolling show the same thing.
const race = $("race");
const progress = (el) => {
  const r = el.getBoundingClientRect();
  return clamp(-r.top / (r.height - innerHeight));
};
const scrollToProgress = (el, p) => scrollTo({ top: el.offsetTop + Math.max(1, p * (el.offsetHeight - innerHeight)), behavior: "instant" });
let playing = null;
function stop() {
  playing = null;
  $("play").textContent = "Play";
}
$("play").addEventListener("click", () => {
  if (playing != null) return stop();
  if (still.matches) return scrollToProgress(race, 1);
  const p = progress(race);
  playing = p > 0.97 ? 0 : p;
  $("play").textContent = "Stop";
});
addEventListener("wheel", stop, { passive: true });
addEventListener("touchmove", stop, { passive: true });
addEventListener("keydown", (e) => { if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"].includes(e.key)) stop(); });
$("loop").addEventListener("change", (e) => {
  stop();
  select(loops.find((l) => l.id === Number(e.target.value)));
  scrollToProgress(race, 0);
});

// ---------- speed ----------
$("median").textContent = sec(latency.p50);
$("latency-text").textContent = `${latency.delivered} of ${latency.sent} live loops arrived. The median took ${sec(latency.p50)}, 95% took at most ${sec(latency.p95)}, and the slowest took ${sec(latency.max)}. The hold lasts ${holdS} seconds, so the price came in time.`;
const TOP = 6800;
const lanes = $("lanes");
lanes.setAttribute("aria-label", `${latency.samples.length} lines, one for each timed loop, from ${sec(latency.min)} to ${sec(latency.max)}. All end well below the ${holdS} second limit.`);
lanes.innerHTML = `${latency.samples.map((ms) => `<div class="lane" style="height:${(100 * ms) / TOP}%;--ms:${ms}ms"><i></i></div>`).join("")}
  <div class="mark-line late" style="bottom:${(100 * holdS * 1000) / TOP}%"><span>${holdS} s: the hold ends and it's too late</span></div>
  <div class="mark-line" style="bottom:${(100 * latency.p50) / TOP}%"><span>median ${sec(latency.p50)}</span></div>`;
let raceStart = null;
const count = (ms) => { $("arrived").textContent = `${latency.samples.filter((x) => x <= ms).length} of ${latency.samples.length} timed loops arrived after ${sec(Math.min(ms, latency.max))}`; };
function raceLanes() {
  lanes.classList.remove("go");
  void lanes.offsetHeight;
  lanes.classList.add("go");
  raceStart = still.matches ? null : performance.now();
  count(still.matches ? Infinity : 0);
}
$("again").addEventListener("click", raceLanes);
count(0);

// ---------- the cliff ----------
const cliff = $("cliff");
const points = speed.filter((p) => p.loopSeconds >= 1);
$("ticks").innerHTML = points.map((p, i) => `<button type="button" data-i="${i}">${p.loopSeconds} s</button>`).join("");
$("ticks").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) scrollToProgress(cliff, (Number(b.dataset.i) + 0.5) / points.length);
});
let cliffShown = -1;
function showCliff(p) {
  const i = Math.min(points.length - 1, Math.floor(p * points.length));
  if (i === cliffShown) return;
  cliffShown = i;
  const { loopSeconds: s, hold6s, noHold } = points[i];
  $("cliff-value").textContent = pct(hold6s.estimate);
  $("cliff-value").classList.toggle("low", s > holdS);
  $("cliff-text").textContent = `${pct(hold6s.estimate)} of the loss from Base price moves is recovered if the full loop takes ${s} s${s === 2 ? ", about what we measured" : ""}. Without the hold it's ${pct(noHold.estimate)}.`;
  [...$("ticks").children].forEach((b, k) => b.setAttribute("aria-pressed", k === i));
  scene?.loopTime(s);
}
const range = (s) => `${pct(s.estimate, 1)} (${pct(s.lo, 1)} to ${pct(s.hi, 1)})`;
$("curve-table").innerHTML = `<thead><tr>${["Full loop", "With the hold", "Same fee without the hold"].map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead>
  <tbody>${speed.map((p) => `<tr class="${p.loopSeconds === 2 ? "on" : p.loopSeconds > holdS ? "off" : ""}"><td>${p.loopSeconds} s${p.loopSeconds === 2 ? " (ours)" : ""}</td><td>${range(p.hold6s)}</td><td>${range(p.noHold)}</td></tr>`).join("")}</tbody>`;

// ---------- the planned test ----------
$("pools").innerHTML = pools.map((p) => `<div><h3>${p.pool} pool on Unichain</h3><p class="big">${pct(p.corrected.estimate)}</p><p>of the loss from Base moves recovered, with the clock corrected</p><dl>${[
  ["As planned", range(p.planned)],
  ["Clock corrected", range(p.corrected)],
  ["Without the hold", range(p.without)],
  ["Loss from Base moves in the week", `${money(p.lossUsd)} on ${money(p.volumeUsd)} of volume`],
  ["Other trades that got it all back", pct(p.refunded, 1)],
].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl></div>`).join("");

// ---------- chains and limits ----------
function short(hash) { return `${hash.slice(0, 10)}…${hash.slice(-6)}`; }
$("chains").innerHTML = [
  ["Base Sepolia", "The price moves in an ordinary Uniswap v4 pool. We have no contract of our own here.", EXPLORER.base + run.tx.base, `Example swap ${short(run.tx.base)}`],
  ["Reactive Lasna", "Our reactive contract sees the swap, compares both pools and decides if the price is worth sending. The hook can't do that, because it can't see Base.", `https://lasna.reactscan.net/address/${contracts.reactive}`, short(contracts.reactive)],
  ["Unichain Sepolia", "Our hook receives the price, checks that it came from Reactive, charges late trades and refunds everyone else.", `https://sepolia.uniscan.xyz/address/${contracts.hook}`, short(contracts.hook)],
].map(([name, text, url, label]) => `<li><h3>${name}</h3><div><p>${text}</p><a href="${url}">${label}</a></div></li>`).join("");

const list = (items) => items.map(([title, text]) => `<li><b>${title}</b>${text}</li>`).join("");
$("works").innerHTML = list([
  [`${totals.charged} of ${totals.early} early bots paid`, `In ${totals.early} of ${totals.loops} live runs the bot's trade came before the price did. The hook took its whole held share every time.`],
  [`${latency.delivered} of ${latency.sent} timed loops arrived`, "There is no server or bot of ours between the chains."],
  [`${totals.refunded} of ${totals.loops} ordinary traders were fully refunded`, "The other one swapped less than a second before the move, and the hook couldn't tell them from a bot."],
]);
$("fails").innerHTML = list([
  ["Large moves get through", "The hold is 0.10%, so a bot that uses a very large price move still keeps most of its profit."],
  ["Every trader waits", "They get 0.10% of each swap back about 6 seconds later, and a swap uses about 100,000 more gas."],
  ["Very small pools can't pay for it", "In the busier pool we studied, a week of warnings would cost about $24 and get back $143. A pool a sixth as deep only breaks even."],
  ["Real bots would adapt", "The replay keeps past trades as they were."],
]);

// ---------- story: the words light up as you scroll ----------
const story = $("story");
for (const node of [...story.childNodes]) {
  const target = node.nodeType === Node.TEXT_NODE ? document.createDocumentFragment() : node.cloneNode(false);
  for (const part of node.textContent.split(/(\s+)/)) {
    if (!part.trim()) {
      target.append(part);
      continue;
    }
    const s = document.createElement("span");
    s.textContent = part;
    target.append(s);
  }
  node.replaceWith(target);
}
const words = [...story.querySelectorAll("span")];

// ---------- things that start when they come into view ----------
select(run);
const seen = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    e.target.classList.add("in");
    seen.unobserve(e.target);
  }
}, { rootMargin: "0px 0px -10% 0px" });
const RISE = ":scope > h2, :scope > p, :scope > ol, .after > div, :scope > .lanes-wrap, .pools > div, #chains li, .limits li";
for (const s of document.querySelectorAll("section:not(.hero, .story, .race, .cliff)")) {
  for (const el of s.querySelectorAll(RISE)) {
    el.classList.add("rise");
    seen.observe(el);
  }
}
// Touch screens have no hover, so the chain in the middle of the screen gets the colour.
if (matchMedia("(hover: none)").matches) {
  const middle = new IntersectionObserver((entries) => entries.forEach((e) => e.target.classList.toggle("on", e.isIntersecting)), { rootMargin: "-50% 0px -50% 0px" });
  for (const li of $("chains").children) middle.observe(li);
}
const lanesSeen = new IntersectionObserver(([e]) => {
  if (!e.isIntersecting) return;
  lanesSeen.disconnect();
  raceLanes();
}, { threshold: 0.45 });
lanesSeen.observe(lanes);

// ---------- every frame ----------
// Positions are measured once and after every change of size, so scrolling never has to wait for the layout.
const views = [...document.querySelectorAll("[data-view]")].map((el) => ({ el, name: el.dataset.view }));
const storyBox = { el: story };
function measure() {
  for (const box of [...views, storyBox]) {
    const r = box.el.getBoundingClientRect();
    box.top = r.top + scrollY;
    box.height = r.height;
  }
  for (const [el] of LABELS) el.w = 0;
}
measure();
new ResizeObserver(measure).observe(document.body);
addEventListener("resize", measure);
document.fonts?.ready.then(measure);
const through = (box, y) => clamp((y - box.top) / (box.height - innerHeight));
const raceBox = views.find((v) => v.el === race);
const cliffBox = views.find((v) => v.el === cliff);
let raceAt = 0; // glides after the scroll position, so the steps of a mouse wheel don't show
let litShown = -1;
let last = performance.now();
function frame(ms) {
  const dt = clamp((ms - last) / 1000, 0, 0.5);
  last = ms;
  if (playing != null) {
    // The first seconds play slowly so people can read. The rest of the hold plays at real speed.
    const now = timeAt(run, playing);
    playing = Math.min(1, railAt(run, now + dt * (now < turnOf(run) ? 0.35 : 1)));
    scrollToProgress(race, playing);
    if (playing >= 1) stop();
  }
  const y = scrollY;
  const middle = y + innerHeight * 0.55;
  const view = views.find((v) => v.top <= middle && v.top + v.height > middle)?.name ?? "hero";
  const goal = playing ?? through(raceBox, y);
  raceAt = playing != null || still.matches || Math.abs(goal - raceAt) < 0.0002 ? goal : raceAt + (goal - raceAt) * (1 - Math.exp(-dt * 14));
  const inRace = view === "race";
  // Outside the race the ring replays the run on its own.
  const now = inRace ? timeAt(run, raceAt) : still.matches ? run.botS + 3.6 : ((ms / 1000) % 11.5) - 1.6;
  if (inRace) showRace(now);
  showLabels(now, inRace);
  if (view === "cliff") showCliff(through(cliffBox, y));
  if (!still.matches) {
    const top = storyBox.top - y;
    const lit = Math.ceil(clamp((innerHeight * 0.86 - top) / (storyBox.height + innerHeight * 0.22)) * words.length);
    if (lit !== litShown) words.forEach((w, i) => w.classList.toggle("lit", i < lit));
    litShown = lit;
  }
  if (raceStart != null) {
    const gone = ms - raceStart;
    count(Math.max(0, gone));
    if (gone > latency.max) raceStart = null;
  }
  scene?.view(view);
  scene?.run({ now, bot: run.botS, warning: run.warningS, end: run.endS });
  scene?.draw(ms, dt, still.matches);
  requestAnimationFrame(frame);
}
showRace(startOf(run));
showCliff(0);
requestAnimationFrame(frame);
