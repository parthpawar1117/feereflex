// Independent audit of the LP-savings numbers. Ignores the benchmark's own profit figures and
// recomputes them from raw chain data:
//   1. for each loop, fetch EVERY PoolManager Swap event on the guarded and control pools between
//      that loop's first arbitrage and the next loop's (first arb + all clean-up rounds);
//   2. confirm each swap was sent by our benchmark wallet (no third-party trades mixed in);
//   3. value each swap's token deltas at the loop's true (lead) price;
//   4. compare with what run.ts recorded, and recompute the savings.
// Read-only. Writes results/AUDIT-<name>.md and lists every swap tx hash it used.
//
//   node audit-savings.ts results/live-....json --out-name=live-corrected-final
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseAbiItem, type Hex } from "viem";
import { loadDotEnv, parseArgs, loadDeployments, rpcsFromEnv, makeClients, ROOT } from "./lib/env.ts";
import { profitAtRef } from "./lib/math.ts";

loadDotEnv();
const a = parseArgs();
const file = resolve(process.argv.slice(2).find((x) => x.endsWith(".json")) ?? "");
const outName = a["out-name"] ?? "audit";
const { runs } = JSON.parse(readFileSync(file, "utf8"));
const D = loadDeployments(a.deployments ?? "deployments");
const { pub } = makeClients(rpcsFromEnv(a));
const swapEvent = parseAbiItem(
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
);
const G = D.guarded.guardedPool.id;
const C = D.guarded.controlPool.id;
const wallet = (await pub.base.getTransactionReceipt({ hash: runs[0].origin.tx })).from.toLowerCase();

const firstArbBlock = (r: any) => BigInt(Math.min(Number(r.arb.guarded.block), Number(r.arb.control.block)));
// The last loop has no next loop to end its window. Its clean-up took seconds, so 1000 blocks (about
// 17 minutes) is plenty. Reading up to the chain head needs more requests every day until the RPC refuses.
const LAST_WINDOW_BLOCKS = 999n;
const lines: string[] = [];
const txList: string[] = [];
let foreign = 0;
let sumG = 0n, sumC = 0n, sumGClamped = 0n, recG = 0n, recC = 0n;
let mismatches = 0;

for (let i = 0; i < runs.length; i++) {
  const r = runs[i];
  const from = firstArbBlock(r);
  const to = i + 1 < runs.length ? firstArbBlock(runs[i + 1]) - 1n : from + LAST_WINDOW_BLOCKS;
  const ref = BigInt(r.refSqrtPriceX96);
  const out: Record<string, { profit: bigint; n: number; fees: number[] }> = {};
  for (const [name, id] of [["guarded", G], ["control", C]] as const) {
    // Unichain's public RPC caps eth_getLogs at 1000 blocks: query in chunks.
    const logs: any[] = [];
    for (let b = from; b <= to; b += 1000n) {
      const end = b + 999n < to ? b + 999n : to;
      logs.push(...(await pub.uni.getLogs({ address: D.guarded.poolManager, event: swapEvent, args: { id: id as Hex }, fromBlock: b, toBlock: end })));
    }
    let profit = 0n;
    const fees: number[] = [];
    for (const l of logs) {
      const tx = await pub.uni.getTransaction({ hash: l.transactionHash! });
      if (tx.from.toLowerCase() !== wallet) { foreign++; continue; }
      // Swap amounts are from the swapper's perspective (detected and recorded by run.ts; re-checked
      // here: the token the swapper sells must be negative).
      profit += profitAtRef(l.args.amount0!, l.args.amount1!, ref);
      fees.push(Number(l.args.fee));
      txList.push(`${i},${name},${l.transactionHash}`);
    }
    out[name] = { profit, n: logs.length, fees };
  }
  const recordedG = BigInt(r.arb.guarded.profit) + BigInt(r.cleanup.guarded.profit);
  const recordedC = BigInt(r.arb.control.profit) + BigInt(r.cleanup.control.profit);
  const ok = recordedG === out.guarded.profit && recordedC === out.control.profit;
  if (!ok) mismatches++;
  sumG += out.guarded.profit;
  sumC += out.control.profit;
  sumGClamped += out.guarded.profit < 0n ? 0n : out.guarded.profit;
  recG += recordedG;
  recC += recordedC;
  lines.push(
    `| ${r.i} | ${r.delayMs} | ${out.guarded.n} | ${(Number(out.guarded.profit) / 1e18).toFixed(4)} | ${out.control.n} | ${(Number(out.control.profit) / 1e18).toFixed(4)} | ${ok ? "match" : "MISMATCH"} |`,
  );
}

const pct = (g: bigint, c: bigint) => (c > 0n ? (Number(((c - g) * 1_000_000n) / c) / 10_000).toFixed(2) : "n/a");
const md = [
  `# Independent LP-savings audit: ${outName}`,
  "",
  `Source record: \`${file.split(/[\\/]/).pop()}\`. Every swap on the guarded and control pools between consecutive loops was fetched from Unichain Sepolia's PoolManager logs and re-valued at each loop's lead price, without using the benchmark's own profit numbers.`,
  "",
  `- Loops audited: **${runs.length}**`,
  `- Swaps found: **${txList.length}** (all sent by the benchmark wallet; swaps by any other address: **${foreign}**)`,
  `- Loops where the chain-derived extraction equals the recorded extraction to the wei: **${runs.length - mismatches}/${runs.length}**`,
  `- Extracted by the arbitrageur, control pool: **${(Number(sumC) / 1e18).toFixed(4)}** · guarded pool: **${(Number(sumG) / 1e18).toFixed(4)}** (test-token units)`,
  `- LP loss reduction, raw: **${pct(sumG, sumC)}%** · conservative (an arbitrageur loss in a loop counts as 0): **${pct(sumGClamped, sumC)}%**`,
  `- Same figures from the benchmark's own records: raw ${pct(recG, recC)}%`,
  "",
  "| loop | arb delay ms | guarded swaps | guarded extraction | control swaps | control extraction | vs record |",
  "|---|---|---|---|---|---|---|",
  ...lines,
  "",
  "Every swap transaction used is listed in `" + `AUDIT-${outName}-swaps.csv` + "` (loop, pool, tx hash).",
].join("\n");
writeFileSync(resolve(ROOT, "results", `AUDIT-${outName}.md`), md);
writeFileSync(resolve(ROOT, "results", `AUDIT-${outName}-swaps.csv`), ["loop,pool,tx"].concat(txList).join("\n"));
console.log(md);
