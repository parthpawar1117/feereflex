// Preflight / health check. Read-only: sends no transactions.
//   node status.ts                          (live, uses .env)
//   node status.ts --deployments deployments/local-fork --base-rpc http://127.0.0.1:8545 ...
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { formatEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadDotEnv, parseArgs, loadDeployments, rpcsFromEnv, makeClients, STATE_VIEW, ROOT } from "./lib/env.ts";
import { hookAbi, reactiveAbi, stateViewAbi } from "./lib/abi.ts";
import { gapBps, invertSqrt } from "./lib/math.ts";

loadDotEnv();
const a = parseArgs();
const dir = a.deployments ?? "deployments";
const rpcs = rpcsFromEnv(a);
const { pub } = makeClients(rpcs);
let problems = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "  ok " : "  !! "} ${msg}`); if (!cond) problems++; };

// Minimums for a full deployment + 24-loop benchmark, from live gas prices (2026-11-15):
// Base 0.006 gwei and Unichain 0.0015 gwei make gas negligible; Unichain needs the 0.01 ETH hook
// funding (HOOK_FUNDING_WEI) on top; Lasna runs at 100 gwei, so react() is the real cost.
const deployed = existsSync(resolve(ROOT, dir, "reactive.json"));
// After deployment the hook and reactive contract are already funded: the wallet only needs benchmark gas.
const MIN = deployed ? { base: 0.0002, uni: 0.002, lasna: 0 } : { base: 0.003, uni: 0.012, lasna: 2 };

console.log("== wallet");
const pk = process.env.PRIVATE_KEY;
if (!pk) ok(false, "PRIVATE_KEY missing from .env (see .env.example)");
else {
  const me = privateKeyToAccount(pk as `0x${string}`).address;
  console.log(`   address ${me}`);
  for (const [k, client] of Object.entries(pub) as [keyof typeof MIN, any][]) {
    try {
      const bal = Number(formatEther(await client.getBalance({ address: me })));
      ok(bal >= MIN[k], `${k.padEnd(5)} balance ${bal.toFixed(4)} (want ≥ ${MIN[k]} ${k === "lasna" ? "lREACT" : "ETH"})`);
    } catch (e) { ok(false, `${k} RPC unreachable: ${String(e).slice(0, 80)}`); }
  }
}

console.log("== deployment");
if (!existsSync(resolve(ROOT, dir, "guarded.json"))) {
  console.log(`   no deployment in ${dir}/ yet: run script/deploy-all.sh`);
} else {
  const D = loadDeployments(dir);
  const hookCode = await pub.uni.getCode({ address: D.guarded.hook });
  ok(!!hookCode && hookCode.length > 2, `hook deployed at ${D.guarded.hook}`);
  ok((BigInt(D.guarded.hook) & 0x3fffn) === 0x2080n, "hook address bits = beforeInitialize | beforeSwap");
  const hookBal = Number(formatEther(await pub.uni.getBalance({ address: D.guarded.hook })));
  ok(hookBal >= 0.002, `hook holds ${hookBal.toFixed(4)} ETH to pay for callbacks`);
  if (D.reactive) {
    const wired = (await pub.uni.readContract({ address: D.guarded.hook, abi: hookAbi, functionName: "reactive" })) as Address;
    ok(wired.toLowerCase() === D.reactive.reactive.toLowerCase(), `hook trusts reactive ${D.reactive.reactive}`);
    try {
      const rcBal = Number(formatEther(await pub.lasna.getBalance({ address: D.reactive.reactive })));
      ok(rcBal >= 0.2, `reactive contract holds ${rcBal.toFixed(3)} lREACT`);
      const sent = await pub.lasna.readContract({ address: D.reactive.reactive, abi: reactiveAbi, functionName: "callbacksSent" });
      console.log(`   reactive has requested ${sent} callbacks so far`);
    } catch (e) { ok(false, `Lasna read failed: ${String(e).slice(0, 80)}`); }
  } else ok(false, "reactive.json missing (step 3 not run)");

  const sv = (chain: "base" | "uni", id: Hex) =>
    pub[chain].readContract({ address: STATE_VIEW[chain === "base" ? 84532 : 1301], abi: stateViewAbi, functionName: "getSlot0", args: [id] });
  const [lead, g, c] = await Promise.all([sv("base", D.lead.pool.id), sv("uni", D.guarded.guardedPool.id), sv("uni", D.guarded.controlPool.id)]);
  const leadOriented = D.reactive?.leadInverted ? invertSqrt(lead[0]) : lead[0];
  console.log(`   gap lead vs guarded: ${gapBps(leadOriented, g[0])} bps, lead vs control: ${gapBps(leadOriented, c[0])} bps`);
  const ref = await pub.uni.readContract({ address: D.guarded.hook, abi: hookAbi, functionName: "refs", args: [D.guarded.guardedPool.id] });
  console.log(`   hook reference: ${ref[0] === 0n ? "none yet" : `set at ${new Date(Number(ref[1]) * 1000).toISOString()} from Base block ${ref[2]}`}`);
}
console.log(problems ? `\n${problems} problem(s) above.` : "\nall checks passed.");
process.exitCode = problems ? 1 : 0;
