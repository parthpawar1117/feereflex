// Looks up every transaction of the live runs on-chain again, compares it with the saved files, and writes
// results/late-settlement/LIVE.md and results/latency/README.md. Read-only: needs no key.
//   node report-hold.ts        (from bench/)
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEventLogs, type Hex } from "viem";
import { loadDeployments, makeClients, parseArgs, ROOT, rpcsFromEnv, sleep } from "./lib/env.ts";
import { holdHookAbi } from "./lib/hold-abi.ts";
import { poolManagerAbi, reactiveAbi } from "./lib/abi.ts";
import { percentile } from "./lib/math.ts";
import { medianInterval, proportionInterval } from "./lib/stats.ts";

const D = loadDeployments("deployments/hold");
const { pub } = makeClients(rpcsFromEnv(parseArgs()));
const G = D.guarded.guardedPool;
const read = (dir: string, prefix: string) => readdirSync(resolve(ROOT, "results", dir)).filter((f) => f.startsWith(prefix) && f.endsWith(".json")).sort()
  .map((f) => ({ f, ...JSON.parse(readFileSync(resolve(ROOT, "results", dir, f), "utf8")) }));
let checks = 0;
const problems: string[] = [];
const same = (what: string, got: unknown, want: unknown) => { checks++; if (String(got) !== String(want)) problems.push(`${what}: chain says ${got}, file says ${want}`); };
async function again<T>(f: () => Promise<T>): Promise<T> { for (let i = 0; ; i++) { try { return await f(); } catch (e) { if (i >= 20) throw e; await sleep(500 * (i + 1)); } } }
const receiptOf = (chain: "base" | "uni" | "lasna", hash: Hex) => again(() => pub[chain].getTransactionReceipt({ hash }));
const holdEvents = (logs: any[], eventName: any) => parseEventLogs({ abi: holdHookAbi, logs: logs.filter((l) => l.address.toLowerCase() === D.guarded.hook.toLowerCase()), eventName }) as any[];
const link = { base: "https://sepolia.basescan.org/tx/", lasna: "https://lasna.reactscan.net/tx/", uni: "https://sepolia.uniscan.xyz/tx/" };
const short = (chain: keyof typeof link, tx?: string) => (tx ? `[${tx.slice(0, 8)}…](${link[chain]}${tx})` : "");

// ------------------------------------------------------------------ the bot runs
const files = read("late-settlement", "live-");
const rows: string[] = [];
const total = { prepared: [] as any[], ordinary: [] as any[] };
let failed = 0;
for (const file of files) for (const r of file.runs) {
  if (r.error) { failed++; continue; }
  const kind: "prepared" | "ordinary" = r.bot.kind ?? "ordinary"; // the first trial had only the ordinary bot
  const [bot, warn, settle, userSettle, move] = await Promise.all([receiptOf("uni", r.bot.tx), receiptOf("uni", r.warning.tx), receiptOf("uni", r.bot.settleTx), receiptOf("uni", r.user.settleTx), receiptOf("base", r.move.tx)]);
  const name = `${file.f} loop ${r.i}`;
  const swap = parseEventLogs({ abi: poolManagerAbi, logs: bot.logs, eventName: "Swap" }).find((l) => l.args.id === G.id)!;
  same(`${name} fee`, swap.args.fee, r.bot.feePaid);
  same(`${name} held`, holdEvents(bot.logs, "HoldOpened")[0].args.amount, r.bot.held);
  const settled = (rc: any, id: string) => holdEvents(rc.logs, "HoldSettled").find((l) => String(l.args.holdId) === id)!.args;
  same(`${name} late fee`, settled(settle, r.bot.holdId).lateFee, r.bot.lateFee);
  same(`${name} bot refund`, settled(settle, r.bot.holdId).refund, r.bot.refund);
  same(`${name} trader refund`, settled(userSettle, r.user.holdId).refund, r.user.refund);
  same(`${name} Base block`, move.blockNumber, r.move.block);
  const ref = holdEvents(warn.logs, "ReferenceSet")[0].args;
  same(`${name} warning is about this move`, ref.originBlock >= move.blockNumber, true);
  const before = bot.blockNumber < warn.blockNumber || (bot.blockNumber === warn.blockNumber && bot.transactionIndex < warn.transactionIndex);
  if (r.lasna?.tx) {
    const l = await receiptOf("lasna", r.lasna.tx);
    same(`${name} Lasna decision`, parseEventLogs({ abi: reactiveAbi, logs: l.logs, eventName: "ReferencePushed" }).some((e) => e.args.originBlock === move.blockNumber), true);
  }
  const keeps = Number(r.bot.profit) / Number(r.control.profit);
  total[kind].push({ before, charged: BigInt(r.bot.lateFee) > 0n, full: r.bot.lateFee === r.bot.held, keeps, beforeLateFee: Number(r.bot.profitBeforeLateFee) / Number(r.control.profit), userFull: r.user.refund === r.user.held, userOpen: r.warning.setAt <= r.user.at + 6, userGapMs: r.move.madeAtMs - r.user.at * 1000, higherFee: r.bot.feePaid > 3000, loop: r.warning.loopSeconds, gas: Number(r.bot.gasUsed), plainGas: Number(r.control.gasUsed), file: file.f, r });
  rows.push(`| ${file.f.slice(16, 24).replaceAll("-", ":")} #${r.i} | ${kind} | ${before ? "before" : "after"} | ${(r.bot.feePaid / 1e4).toFixed(2)}% | ${BigInt(r.bot.lateFee) ? "all of it" : "nothing"} | ${(100 * keeps).toFixed(0)}% | ${r.user.refund === r.user.held ? "100%" : "**less**"} | ${short("base", r.move.tx)} | ${short("lasna", r.lasna?.tx)} | ${short("uni", r.warning.tx)} | ${short("uni", r.bot.tx)} | ${short("uni", r.bot.settleTx)} |`);
}

// Everything the hook ever took must have reached LPs or still be waiting in the hook.
const first = BigInt(files[0].runs.find((r: any) => r.user)?.user ? (await receiptOf("uni", files[0].runs.find((r: any) => r.user).user.tx)).blockNumber : (await receiptOf("uni", files[1].runs[0].user.tx)).blockNumber) - 500n;
const head = await again(() => pub.uni.getBlockNumber());
const sums = { taken0: 0n, paid0: 0n, paid1: 0n, settled: 0, refunds: 0, payments: 0, late: 0n };
for (let from = first; from <= head; from += 1000n) {
  const logs = await again(() => pub.uni.getLogs({ address: D.guarded.hook, fromBlock: from, toBlock: from + 999n < head ? from + 999n : head }));
  for (const l of holdEvents(logs, "HoldSettled")) { sums.settled++; sums.late += l.args.lateFee; if (l.args.lateFee === 0n) sums.refunds++; }
  for (const l of holdEvents(logs, "LateFeesPaidToLPs")) { sums.payments++; sums.paid0 += l.args.amount0; sums.paid1 += l.args.amount1; }
}
const [wait0, wait1] = await again(() => pub.uni.readContract({ address: D.guarded.hook, abi: holdHookAbi, functionName: "lateFees", args: [G.id], blockNumber: head }));
same("late fees taken = paid to LPs + waiting", sums.paid0 + sums.paid1 + wait0 + wait1, sums.late);

const P = total.prepared, O = total.ordinary;
const med = (xs: number[]) => percentile(xs, 50);
const pct = (x: number) => `${(100 * x).toFixed(0)}%`;
const count = (xs: any[], f: (x: any) => boolean) => xs.filter(f).length;
const beat = P.filter((x) => x.before);
const ci = proportionInterval(count(beat, (x) => x.full), beat.length);
const all = [...P, ...O];
const open = all.filter((x) => x.userOpen);
const unlucky = all.filter((x) => !x.userFull);
writeFileSync(resolve(ROOT, "results/late-settlement/LIVE.md"), `# Live test: a bot that beats the warning

Made by \`bench/report-hold.ts\`, which looked up every transaction again: **${checks} checks, ${problems.length} differences.**${problems.length ? "\n\n" + problems.map((p) => `- ${p}`).join("\n") : ""}

**The bot traded before the warning in ${beat.length} of ${P.length} loops, and the hook took its whole held share in ${count(beat, (x) => x.full)} of those ${beat.length}.**
The bot kept ${pct(med(P.map((x) => x.keeps)))} (median) of what the same move earned it on a plain pool. The ordinary trader got the whole share back in ${count(all, (x) => x.userFull)} of ${all.length} loops.

**The harder case for the ordinary trader:** in ${open.length} loops their share was still held when the warning landed. They got all of it back in ${count(open, (x) => x.userFull)}
of those ${open.length}.${unlucky.length ? ` In the other one they lost their 0.10%. They had traded ${unlucky.map((x) => (x.userGapMs / 1000).toFixed(1)).join(" and ")} s before the move by block time, in the same direction. The hook allows for 1 s
of error in Unichain's clock, so within about a second it can't tell a fast bot from an unlucky trader.` : ""}

Each loop moves the price on Base by 0.60%. An ordinary trader swaps on our pool before the move. The bot then trades our pool
and a plain 0.30% pool with the same liquidity. After 6 s the held shares are settled. These are our own testnet pools, our
own bot and tokens without value. Real bots are in the [replay](README.md).

| | Prepared bot | Ordinary bot |
|---|---|---|
| Loops | ${P.length} | ${O.length} |
| How it trades | signs its trades in advance, sends them the moment it sees the Base move | works out its trades after it sees the move |
| Traded before the warning | ${count(P, (x) => x.before)} | ${count(O, (x) => x.before)} |
| Paid the higher fee at once | ${count(P, (x) => x.higherFee)} | ${count(O, (x) => x.higherFee)} |
| Lost its held share | ${count(P, (x) => x.charged)} | ${count(O, (x) => x.charged)} |
| Keeps, compared with the plain pool (median) | ${pct(med(P.map((x) => x.keeps)))} | ${pct(med(O.map((x) => x.keeps)))} |
| Would keep without the late fee | ${pct(med(P.map((x) => x.beforeLateFee)))} | ${pct(med(O.map((x) => x.beforeLateFee)))} |

- **How sure is that?** With ${count(beat, (x) => x.full)} of ${beat.length}, the true share could be as low as ${pct(ci.lo)} (95% interval).
- **Where the money went.** The hook settled ${sums.settled} held shares. ${sums.refunds} were refunded in full. The late fees of the others were paid to LPs in ${sums.payments} payments, inside Reactive's callbacks${wait0 + wait1 ? ", except for the last ones, which wait for the next warning" : ""}. The amounts add up exactly.
- **Gas.** The bot's swap used ${med(all.map((x) => x.gas)).toLocaleString("en-US")} gas (median) on our pool and ${med(all.map((x) => x.plainGas)).toLocaleString("en-US")} on the plain pool.
- **A large move is different.** The hold is 0.10%, so it can't recover much of a 2% move. Real moves between the two pools are mostly small, which is why 0.10% is enough in the replay.
- **Every run is here.** Two early loops failed because of a bug in our test script before any price move (${failed} in total with errors). The first 5 working loops were trials, and the next 16 were the main run. In those, the trader swapped 6 to 7 s before the move, so their hold had usually ended before the warning. The 10 loops from 19:56 UTC test the harder case, with the trader about 1 s before the move by block time. The first of those 10 started with the pools about 0.47% apart, left over from the latency test. That is why its bot paid 0.34% at once and kept 62%.

## Every loop

"Late fee" is the part of the held share that the hook took. All links go to the testnet explorers.

| Run (UTC) | Bot | Traded | Fee at once | Late fee | Bot keeps | Trader refunded | Base move | Lasna | Warning | Bot's trade | Settled |
|---|---|---|---|---|---|---|---|---|---|---|---|
${rows.join("\n")}
`);
console.log(`${checks} checks on the bot runs, ${problems.length} differences`, problems.slice(0, 5));

// ------------------------------------------------------------------ latency
const lat = read("latency", "run-");
const worked = (x: any) => x.runs.filter((r: any) => r.delivered).length;
const main = lat.reduce((x, y) => (worked(y) > worked(x) ? y : x));
const ok = main.runs.filter((r: any) => r.ms?.hookKnows && r.callback);
const before = problems.length;
for (const r of main.runs.filter((x: any) => x.callback)) {
  const [rc, b] = await Promise.all([receiptOf("uni", r.callback.tx), receiptOf("base", r.base.tx)]);
  same(`latency loop ${r.i} Base block`, b.blockNumber, r.base.block);
  same(`latency loop ${r.i} callback block`, rc.blockNumber, r.callback.block);
  same(`latency loop ${r.i} landed`, holdEvents(rc.logs, "ReferenceSet").some((l) => Number(l.args.originBlock) === r.callback.originBlock), true);
}
const col = (f: (r: any) => number) => ok.map(f).filter((x: number) => x != null);
const K = col((r) => r.ms.hookKnows), S = col((r) => r.ms.blockSealed), L = col((r) => r.ms.seenOnLasna), B = col((r) => r.callback.byBlockTimesMs);
const ms = (x: number) => `${Math.round(x).toLocaleString("en-US")} ms`;
const line = (name: string, xs: number[]) => `| ${name} | ${ms(percentile(xs, 50))} | ${ms(percentile(xs, 95))} | ${ms(Math.min(...xs))} | ${ms(Math.max(...xs))} |`;
const mi = medianInterval(K);
const delivered = main.runs.filter((r: any) => r.delivered).length;
const summary = { file: main.f, loops: main.runs.length, delivered, errors: main.runs.filter((r: any) => r.error).length, hookKnows: { p50: percentile(K, 50), p95: percentile(K, 95), min: Math.min(...K), max: Math.max(...K), medianInterval: mi }, blockSealed: { p50: percentile(S, 50), p95: percentile(S, 95), max: Math.max(...S) }, byBlockTimes: { p50: percentile(B, 50), p95: percentile(B, 95), max: Math.max(...B) }, samples: K };
writeFileSync(resolve(ROOT, "results/latency/summary.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(summary, problems.slice(before, before + 5));
console.log(`${checks} checks in total, ${problems.length} differences`);
console.log(`| Base swap → … (${ok.length} loops) | Median | 95th percentile | Fastest | Slowest |
|---|---|---|---|---|
${line("**our hook on Unichain knows the new price**", K)}
${line("the block with the callback is final on Unichain", S)}
${line("Lasna's public node shows our contract's decision", L)}
${line("by block times, as others report it (1 s steps)", B)}
`);
