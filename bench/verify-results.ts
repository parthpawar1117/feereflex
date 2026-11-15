// Independently re-checks every transaction hash in a benchmark result file against the chains:
// receipt exists, status success, block number matches the record, `to` is the expected contract,
// and every callback was delivered by someone OTHER than our own wallet (i.e. by Reactive).
// Read-only.
//
//   node verify-results.ts results/live-....json
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadDotEnv, parseArgs, loadDeployments, rpcsFromEnv, makeClients } from "./lib/env.ts";

loadDotEnv();
const a = parseArgs();
const file = resolve(process.argv.find((x) => x.endsWith(".json")) ?? "");
const { runs } = JSON.parse(readFileSync(file, "utf8"));
const D = loadDeployments(a.deployments ?? "deployments");
const { pub } = makeClients(rpcsFromEnv(a));
const lc = (s?: string | null) => (s ?? "").toLowerCase();

let checked = 0;
const problems: string[] = [];
const deliverers = new Set<string>();
let ourWallet = "";

async function check(chain: "base" | "uni" | "lasna", label: string, tx: string | undefined, expectTo: string, expectBlock?: string) {
  if (!tx) { problems.push(`${label}: missing hash`); return; }
  try {
    const r = await pub[chain].getTransactionReceipt({ hash: tx as `0x${string}` });
    checked++;
    if (r.status !== "success") problems.push(`${label}: status ${r.status}`);
    if (expectBlock && r.blockNumber.toString() !== expectBlock) problems.push(`${label}: block ${r.blockNumber} != recorded ${expectBlock}`);
    if (expectTo && lc(r.to) !== lc(expectTo)) problems.push(`${label}: to ${r.to} != expected ${expectTo}`);
    return r;
  } catch (e) {
    problems.push(`${label}: receipt not found (${String(e).slice(0, 80)})`);
  }
}

for (const r of runs) {
  const p = `loop ${r.i}`;
  const o = await check("base", `${p} origin`, r.origin.tx, D.lead.swapTest, r.origin.block);
  if (o) ourWallet = lc(o.from);
  if (r.lasna?.tx) await check("lasna", `${p} lasna react`, r.lasna.tx, "", r.lasna.block); // sent by Reactive's system, to the system contract
  else problems.push(`${p}: no Lasna react tx recorded`);
  const cb = await check("uni", `${p} callback`, r.callback?.tx, D.guarded.callbackProxy, r.callback?.block);
  if (cb) deliverers.add(lc(cb.from));
  for (const side of ["guarded", "control"] as const)
    if (!r.arb[side].skipped) await check("uni", `${p} arb ${side}`, r.arb[side].tx, D.guarded.swapTest, r.arb[side].block);
}
if (ourWallet && deliverers.has(ourWallet)) problems.push("a callback was sent by OUR wallet: not a Reactive delivery");

console.log(`checked ${checked} transaction receipts across Base Sepolia, Lasna and Unichain Sepolia`);
console.log(`callback senders (Reactive deliverers): ${[...deliverers].join(", ")}; our wallet: ${ourWallet}`);
console.log(problems.length ? `PROBLEMS (${problems.length}):\n  ${problems.join("\n  ")}` : "all receipts match the recorded data: status success, blocks and target contracts correct");
process.exitCode = problems.length ? 1 : 0;
