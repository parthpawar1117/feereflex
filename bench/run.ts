// FeeReflex live benchmark.
//
// One loop = one price shock on the Base lead pool, then:
//   1. measure how long until the hook on Unichain holds the new reference (full loop latency),
//      with the Lasna leg in between, from chain timestamps AND wall-clock receipts;
//   2. after a chosen delay, a rational arbitrageur trades BOTH Unichain pools (guarded + control,
//      identical liquidity) toward the true price; we record what it extracts from each;
//   3. clean-up rounds until neither pool is profitable to arbitrage, so every unit of value the
//      arbitrageur can take is counted (same accounting as test_LPsKeepMoreOfTheGap).
// Sweeping the delay answers: "how slow does an arbitrageur have to be for FeeReflex to pay LPs?"
//
//   node run.ts --delays 0,1000,2000,3000,5000,8000 --repeat 4 --shock-bps 200
//
// Results are appended to a JSON file after every loop, so an interrupted run keeps its data.
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { execSync } from "node:child_process";
import { parseEventLogs, type Address, type Hex } from "viem";
import { loadDotEnv, parseArgs, loadDeployments, rpcsFromEnv, makeClients, STATE_VIEW, ROOT, sleep, receipt, type PoolInfo } from "./lib/env.ts";
import { poolSwapTestAbi, stateViewAbi, poolManagerAbi, hookAbi, reactiveAbi } from "./lib/abi.ts";
import { arbPlan, invertSqrt, movePriceBps, profitAtRef, gapBps } from "./lib/math.ts";

loadDotEnv();
const a = parseArgs();
const D = loadDeployments(a.deployments ?? "deployments");
if (!D.reactive) throw new Error("reactive.json missing: run the deployment first");
const pk = process.env.PRIVATE_KEY;
if (!pk) throw new Error("PRIVATE_KEY not set (put it in .env)");
const rpcs = rpcsFromEnv(a);
const { pub, wallet, account } = makeClients(rpcs, pk);
if (!wallet || !account) throw new Error("wallet unavailable");

const delays = (a.delays ?? "0,1000,2000,3000,5000,8000").split(",").map(Number);
const repeat = Number(a.repeat ?? 4);
const shockBps = Number(a["shock-bps"] ?? 200);
const refTimeoutMs = Number(a["ref-timeout-ms"] ?? 30_000);
const gapMs = Number(a["gap-ms"] ?? 4_000);
const pollMs = Number(a["poll-ms"] ?? 150);
const label = a.label ?? "live";
const out = resolve(ROOT, a.out ?? `results/${label}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
mkdirSync(dirname(out), { recursive: true });

const leadEthIsToken0 = D.lead.token0Symbol === "tETH";
const inverted = D.reactive.leadInverted;
const G = D.guarded.guardedPool;
const C = D.guarded.controlPool;
const BASE_FEE = 3000;

// ---------------------------------------------------------------- chain helpers
let nonce = {
  base: await pub.base.getTransactionCount({ address: account.address, blockTag: "pending" }),
  uni: await pub.uni.getTransactionCount({ address: account.address, blockTag: "pending" }),
};

// Highest Unichain block containing one of OUR transactions. Unichain reads are pinned to at least
// this block so a lagging load-balanced RPC node can never show us state from before our own swap.
let lastUniBlock = 0n;
const noteUniBlock = (b: bigint) => { if (b > lastUniBlock) lastUniBlock = b; };

/** Retry a read pinned to `block` until the RPC node has that block (lagging nodes say "not found"). */
async function pinned<T>(chain: "base" | "uni", block: bigint, read: (blockNumber?: bigint) => Promise<T>): Promise<T> {
  if (chain !== "uni" || lastUniBlock === 0n) return read();
  for (let i = 0; ; i++) {
    try {
      const head = await pub.uni.getBlockNumber();
      if (head >= block) return await read(head); // newest state the node has, never older than our write
    } catch (e) {
      if (i > 40) throw e;
    }
    await sleep(100);
  }
}

async function sqrtPrice(chain: "base" | "uni", id: Hex): Promise<bigint> {
  const client = pub[chain];
  const r = await pinned(chain, lastUniBlock, (blockNumber) =>
    client.readContract({
      address: STATE_VIEW[chain === "base" ? D.lead.chainId : D.guarded.chainId],
      abi: stateViewAbi,
      functionName: "getSlot0",
      args: [id],
      blockNumber,
    }),
  );
  return r[0];
}

async function quoteAtLatestWrite(id: Hex, zeroForOne: boolean) {
  return pinned("uni", lastUniBlock, (blockNumber) =>
    pub.uni.readContract({ address: D.guarded.hook, abi: hookAbi, functionName: "quoteFee", args: [id, zeroForOne], blockNumber }),
  );
}

async function sendSwap(chain: "base" | "uni", pool: PoolInfo, zeroForOne: boolean, limit: bigint): Promise<Hex> {
  const swapTest = chain === "base" ? D.lead.swapTest : D.guarded.swapTest;
  return wallet![chain].writeContract({
    address: swapTest,
    abi: poolSwapTestAbi,
    functionName: "swap",
    args: [
      pool.key,
      { zeroForOne, amountSpecified: -(10n ** 30n), sqrtPriceLimitX96: limit }, // exact-in, bounded by the limit
      { takeClaims: false, settleUsingBurn: false },
      "0x",
    ],
    nonce: nonce[chain]++,
    gas: 700_000n, // fixed: estimation would add a round-trip to every timed transaction
  });
}

let signConvention: "swapper" | "pool" | null = null;

/** Decode our pool's Swap event; return amounts from the SWAPPER's perspective (+ = received). */
function swapFromReceipt(logs: any[], id: Hex, zeroForOne: boolean) {
  const ev = parseEventLogs({ abi: poolManagerAbi, logs, eventName: "Swap" }).find((l) => l.args.id === id);
  if (!ev) throw new Error(`no Swap event for ${id}`);
  let { amount0, amount1 } = ev.args;
  // Whoever sells token0 must pay token0. If the event shows that as negative, it is in the
  // swapper's perspective; if positive, it is the pool's. Detected from data, not assumed.
  const paid = zeroForOne ? amount0 : amount1;
  const conv = paid < 0n ? "swapper" : "pool";
  if (signConvention && signConvention !== conv) throw new Error("inconsistent Swap sign convention");
  signConvention = conv;
  if (conv === "pool") [amount0, amount1] = [-amount0, -amount1];
  return { amount0, amount1, fee: Number(ev.args.fee), sqrtPriceX96: ev.args.sqrtPriceX96 };
}

type ArbResult = {
  skipped: boolean;
  quotedFee?: number;
  paidFee?: number;
  tx?: Hex;
  block?: string;
  sentAtMs?: number;
  profit: string; // token1 wei of the guarded-chain orientation, valued at the true price
};

/** Send one arbitrage on each pool (guarded first, then control), back to back, same delay. */
async function arbBoth(ref: bigint): Promise<{ guarded: ArbResult; control: ArbResult }> {
  const [curG, curC] = await Promise.all([sqrtPrice("uni", G.id), sqrtPrice("uni", C.id)]);
  const dirG = ref < curG;
  const quote = await quoteAtLatestWrite(G.id, dirG);
  // The arbitrageur reads the fee it expects to pay right now. If the reference lands between this
  // read and its swap, it pays the higher fee on a trade sized for the lower one: that's the race.
  const planG = arbPlan(ref, curG, quote[0]);
  const planC = arbPlan(ref, curC, BASE_FEE);
  const sends: Array<Promise<{ hash: Hex; sentAtMs: number } | null>> = [
    planG.profitable ? sendSwap("uni", G, planG.zeroForOne, planG.limit).then((hash) => ({ hash, sentAtMs: Date.now() })) : Promise.resolve(null),
  ];
  // nonce order: guarded first, then control
  const g = await sends[0];
  const c = planC.profitable ? { hash: await sendSwap("uni", C, planC.zeroForOne, planC.limit), sentAtMs: Date.now() } : null;
  const finish = async (s: typeof g, pool: PoolInfo, zeroForOne: boolean, quotedFee: number): Promise<ArbResult> => {
    if (!s) return { skipped: true, profit: "0", quotedFee };
    const r = await receipt(pub.uni, s.hash, pollMs);
    noteUniBlock(r.blockNumber);
    if (r.status !== "success") return { skipped: true, profit: "0", tx: s.hash, quotedFee };
    const sw = swapFromReceipt(r.logs, pool.id, zeroForOne);
    return {
      skipped: false,
      quotedFee,
      paidFee: sw.fee,
      tx: s.hash,
      block: r.blockNumber.toString(),
      gasUsed: r.gasUsed.toString(),
      sentAtMs: s.sentAtMs,
      profit: profitAtRef(sw.amount0, sw.amount1, ref).toString(),
    };
  };
  const [rg, rc] = await Promise.all([finish(g, G, planG.zeroForOne, quote[0]), finish(c, C, planC.zeroForOne, BASE_FEE)]);
  return { guarded: rg, control: rc };
}

/**
 * Keep arbitraging a pool until it isn't profitable anymore. Returns total extracted value.
 *
 * Every read is pinned to the block of our latest receipt (read-your-writes). Public RPCs are load
 * balanced: an unpinned "latest" read right after a swap can hit a node that hasn't seen it yet,
 * which made v1 of this loop re-send an already-executed trade, revert (PriceLimitAlreadyExceeded)
 * and stop early, leaving the guarded pool unconverged. Reverts are now counted, never hidden.
 */
async function cleanup(pool: PoolInfo, guarded: boolean, ref: bigint): Promise<{ profit: bigint; rounds: number; reverts: number }> {
  let total = 0n;
  let rounds = 0;
  let reverts = 0;
  for (; rounds < 12; rounds++) {
    const cur = await sqrtPrice("uni", pool.id);
    const fee = guarded ? (await quoteAtLatestWrite(pool.id, ref < cur))[0] : BASE_FEE;
    const plan = arbPlan(ref, cur, fee);
    if (!plan.profitable) break;
    const hash = await sendSwap("uni", pool, plan.zeroForOne, plan.limit);
    const r = await receipt(pub.uni, hash, pollMs);
    noteUniBlock(r.blockNumber);
    if (r.status !== "success") { reverts++; if (reverts > 2) break; continue; }
    const sw = swapFromReceipt(r.logs, pool.id, plan.zeroForOne);
    total += profitAtRef(sw.amount0, sw.amount1, ref);
  }
  return { profit: total, rounds, reverts };
}

/** Poll Unichain for the hook's ReferenceSet carrying this loop's origin block (or a newer one). */
async function waitReference(fromBlock: bigint, originBlock: bigint, deadline: number) {
  while (Date.now() < deadline) {
    const logs = await pub.uni.getContractEvents({
      address: D.guarded.hook,
      abi: hookAbi,
      eventName: "ReferenceSet",
      args: { id: G.id },
      fromBlock,
    });
    const hit = logs.find((l) => (l.args.originBlock ?? 0n) >= originBlock);
    if (hit) {
      const seenAtMs = Date.now();
      const [blk, cbRcpt] = await Promise.all([
        pub.uni.getBlock({ blockNumber: hit.blockNumber! }),
        pub.uni.getTransactionReceipt({ hash: hit.transactionHash! }),
      ]);
      return {
        tx: hit.transactionHash!,
        block: hit.blockNumber!.toString(),
        timestamp: Number(blk.timestamp),
        gasUsed: cbRcpt.gasUsed.toString(), // whole callback tx, executed by Reactive's proxy
        from: cbRcpt.from,
        seenAtMs,
        ref: hit.args.refSqrtPriceX96!.toString(),
        reactTimestamp: Number(hit.args.reactTimestamp),
        originBlockInEvent: hit.args.originBlock!.toString(),
      };
    }
    await sleep(pollMs);
  }
  return null;
}

/** Find the Lasna transaction where the reactive contract decided to push this loop's reference. */
async function findLasnaLeg(fromBlock: bigint, originBlock: bigint) {
  try {
    const logs = await pub.lasna.getContractEvents({ address: D.reactive!.reactive, abi: reactiveAbi, eventName: "ReferencePushed", fromBlock });
    const hit = logs.find((l) => l.args.originBlock === originBlock);
    if (!hit) return null;
    const [blk, rcpt] = await Promise.all([
      pub.lasna.getBlock({ blockNumber: hit.blockNumber! }),
      pub.lasna.getTransactionReceipt({ hash: hit.transactionHash! }),
    ]);
    return {
      tx: hit.transactionHash!,
      block: hit.blockNumber!.toString(),
      timestamp: Number(blk.timestamp),
      gasUsed: rcpt.gasUsed.toString(), // whole react() tx on Lasna, paid in lREACT
      gapBps: Number(hit.args.gapBps),
      reason: Number(hit.args.reason),
    };
  } catch (e) {
    return { error: String(e).slice(0, 200) };
  }
}

// ---------------------------------------------------------------- main
const meta = {
  label,
  startedAt: new Date().toISOString(),
  commit: (() => { try { return execSync("git rev-parse --short HEAD", { cwd: ROOT }).toString().trim(); } catch { return "unknown"; } })(),
  rpcHosts: Object.fromEntries(Object.entries(rpcs).map(([k, v]) => [k, new URL(v).host])),
  params: { delays, repeat, shockBps, refTimeoutMs, gapMs, pollMs },
  contracts: { hook: D.guarded.hook, reactive: D.reactive.reactive, leadPool: D.lead.pool.id, guardedPool: G.id, controlPool: C.id },
  leadInverted: inverted,
};
const runs: any[] = [];
const save = () => writeFileSync(out, JSON.stringify({ meta, signConvention, runs }, null, 2));

const wired = await pub.uni.readContract({ address: D.guarded.hook, abi: hookAbi, functionName: "reactive" });
if ((wired as Address).toLowerCase() !== D.reactive.reactive.toLowerCase()) throw new Error("hook is not wired to the reactive contract (run script/Wire.s.sol)");

const schedule: number[] = [];
for (let r = 0; r < repeat; r++) schedule.push(...delays); // round-robin: each delay sees similar network conditions
console.log(`FeeReflex benchmark [${label}]: ${schedule.length} loops, shock ±${shockBps} bps, delays ${delays.join("/")} ms -> ${out}`);

for (let i = 0; i < schedule.length; i++) {
  const delayMs = schedule[i];
  const up = i % 2 === 0; // alternate so prices oscillate around the start instead of drifting away
  const curLead = await sqrtPrice("base", D.lead.pool.id);
  // "up" = tETH gets more expensive in tUSD. In the lead pool's own orientation that's +bps if tETH
  // is token0, otherwise the price (tETH per tUSD) moves the other way.
  const leadBps = (up ? 1 : -1) * (leadEthIsToken0 ? 1 : -1) * shockBps;
  const target = movePriceBps(curLead, leadBps);
  const zeroForOne = target < curLead;
  const [uniStart, lasnaStart] = await Promise.all([pub.uni.getBlockNumber(), pub.lasna.getBlockNumber().catch(() => 0n)]);

  const sentAtMs = Date.now();
  const hash = await sendSwap("base", D.lead.pool, zeroForOne, target);
  const rcpt = await receipt(pub.base, hash, pollMs);
  const minedSeenAtMs = Date.now();
  if (rcpt.status !== "success") { console.log(`loop ${i}: shock reverted, skipping`); continue; }
  const originBlk = await pub.base.getBlock({ blockNumber: rcpt.blockNumber });
  const leadAfter = swapFromReceipt(rcpt.logs, D.lead.pool.id, zeroForOne).sqrtPriceX96;
  const ref = inverted ? invertSqrt(leadAfter) : leadAfter; // true price, in the guarded pool's orientation

  const refP = waitReference(uniStart, rcpt.blockNumber, minedSeenAtMs + refTimeoutMs);
  await sleep(Math.max(0, minedSeenAtMs + delayMs - Date.now()));
  const gapAtArb = gapBps(ref, await sqrtPrice("uni", G.id));
  const first = await arbBoth(ref);
  const callback = await refP;
  const cg = await cleanup(G, true, ref);
  const cc = await cleanup(C, false, ref);
  const lasna = await findLasnaLeg(lasnaStart, rcpt.blockNumber);

  const run = {
    i,
    delayMs,
    direction: up ? "up" : "down",
    gapAtArbBps: gapAtArb,
    origin: { tx: hash, block: rcpt.blockNumber.toString(), timestamp: Number(originBlk.timestamp), gasUsed: rcpt.gasUsed.toString(), sentAtMs, minedSeenAtMs },
    lasna,
    callback,
    latency: callback
      ? {
          fullLoopChainSec: callback.timestamp - Number(originBlk.timestamp),
          fullLoopWallMs: callback.seenAtMs - minedSeenAtMs,
          lasnaLegSec: lasna && "timestamp" in lasna ? lasna.timestamp - Number(originBlk.timestamp) : null,
        }
      : null,
    arb: first,
    cleanup: {
      guarded: { profit: cg.profit.toString(), rounds: cg.rounds, reverts: cg.reverts },
      control: { profit: cc.profit.toString(), rounds: cc.rounds, reverts: cc.reverts },
    },
    refSqrtPriceX96: ref.toString(),
  };
  runs.push(run);
  save();
  const lat = run.latency ? `${run.latency.fullLoopWallMs} ms wall / ${run.latency.fullLoopChainSec} s chain` : "NO CALLBACK";
  console.log(
    `loop ${String(i).padStart(2)} delay ${String(delayMs).padStart(5)} ms | loop ${lat} | arb fee guarded ${first.guarded.paidFee ?? "-"} vs control ${first.control.paidFee ?? "-"} pips`,
  );
  await sleep(gapMs);
}
save();
console.log(`done: ${runs.length} loops -> ${out}\nnext: node summary.ts ${out}`);
