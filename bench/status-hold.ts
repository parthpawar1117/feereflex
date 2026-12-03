// Health check of the second version. Read-only: it sends no transactions.
//   node status-hold.ts        (from bench/)
import { formatEther } from "viem";
import { loadDotEnv, loadDeployments, makeClients, parseArgs, rpcsFromEnv } from "./lib/env.ts";
import { holdHookAbi } from "./lib/hold-abi.ts";
import { reactiveAbi } from "./lib/abi.ts";

loadDotEnv();
const a = parseArgs();
const D = loadDeployments(a.deployments ?? "deployments/hold");
const { pub } = makeClients(rpcsFromEnv(a));
if (!D.reactive) throw new Error("reactive.json missing");
let problems = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "  ok " : "  !! "} ${msg}`); if (!cond) problems++; };

const hook = { address: D.guarded.hook, abi: holdHookAbi } as const;
ok((BigInt(D.guarded.hook) & 0x3fffn) === 0x20c4n, "hook address bits: beforeInitialize, beforeSwap, afterSwap, afterSwapReturnDelta");
ok((await pub.uni.readContract({ ...hook, functionName: "reactive" })).toLowerCase() === D.reactive.reactive.toLowerCase(), "the hook trusts our reactive contract");
ok((await pub.lasna.readContract({ address: D.reactive.reactive, abi: reactiveAbi, functionName: "hook" })).toLowerCase() === D.guarded.hook.toLowerCase(), "the reactive contract calls our hook");
console.log(`      holds ${await pub.uni.readContract({ ...hook, functionName: "holdPips" })} pips for ${await pub.uni.readContract({ ...hook, functionName: "holdSeconds" })} s`);

// The hook works out when a Base block was made from its number. Compare with the time Base itself reports.
const head = await pub.base.getBlockNumber();
for (const back of [5n, 100_000n, 2_000_000n]) {
  const block: any = await pub.base.request({ method: "eth_getBlockByNumber", params: [`0x${(head - back).toString(16)}`, false] });
  const ms = await pub.uni.readContract({ ...hook, functionName: "leadTimeMs", args: [head - back] });
  ok(Number(ms) === Number(block.timestampMs), `clock for Base block ${head - back}: off by ${Number(ms) - Number(block.timestampMs)} ms`);
}

const [hookEth, react] = await Promise.all([pub.uni.getBalance({ address: D.guarded.hook }), pub.lasna.getBalance({ address: D.reactive.reactive })]);
ok(hookEth > 10n ** 15n, `hook holds ${formatEther(hookEth)} ETH to pay for callbacks`);
ok(react > 10n ** 17n, `reactive contract holds ${formatEther(react)} lREACT`);
process.exit(problems ? 1 : 0);
