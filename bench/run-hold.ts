// Live test of the second version: a bot that does NOT wait for the warning.
//
// One loop:
//   1. An ordinary trader makes the same swap on our Unichain pool and on a plain pool with the same liquidity.
//   2. The price moves on the Base pool.
//   3. As soon as the bot sees that, it trades both pools.
//   4. The warning lands through Lasna.
//   5. When the 6 s are over, the held shares are settled: the bot pays, the ordinary trader is refunded.
//   6. Both pools are moved to the Base price, so the next loop starts from a closed gap.
//
//   node run-hold.ts --loops 12 --shock-bps 60        (from bench/; needs PRIVATE_KEY in .env)
// Saves after every loop, and keeps loops that went wrong.
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEventLogs, type Hex } from "viem";
import { loadDotEnv, loadDeployments, makeClients, parseArgs, receipt, ROOT, rpcsFromEnv, sleep, STATE_VIEW, type PoolInfo } from "./lib/env.ts";
import { holdHookAbi } from "./lib/hold-abi.ts";
import { poolManagerAbi, poolSwapTestAbi, reactiveAbi, stateViewAbi } from "./lib/abi.ts";
import { arbPlan, gapBps, invertSqrt, movePriceBps, profitAtRef } from "./lib/math.ts";

loadDotEnv();
const a = parseArgs();
const D = loadDeployments(a.deployments ?? "deployments/hold");
const pk = process.env.PRIVATE_KEY;
if (!pk || !D.reactive) throw new Error("PRIVATE_KEY or reactive.json missing");
const { pub, wallet, account } = makeClients(rpcsFromEnv(a), pk);
if (!wallet || !account) throw new Error("wallet unavailable");
const loops = Number(a.loops ?? 12);
const shockBps = Number(a["shock-bps"] ?? 60);
const G = D.guarded.guardedPool;
const C = D.guarded.controlPool;
const hook = D.guarded.hook;
const traderData = `0x${account.address.slice(2).padStart(64, "0")}` as Hex; // who gets refunds
const ethIs0 = D.guarded.token0Symbol === "tETH";

const nonce = {
  base: await pub.base.getTransactionCount({ address: account.address, blockTag: "pending" }),
  uni: await pub.uni.getTransactionCount({ address: account.address, blockTag: "pending" }),
};
let seen = 0n; // newest Unichain block with one of our transactions, so a slow RPC node can't show older state

async function price(chain: "base" | "uni", id: Hex): Promise<bigint> {
  for (let i = 0; ; i++) {
    try {
      const blockNumber = chain === "uni" ? await pub.uni.getBlockNumber({ cacheTime: 0 }) : undefined;
      if (blockNumber === undefined || blockNumber >= seen) {
        const r = await pub[chain].readContract({ address: STATE_VIEW[chain === "base" ? 84532 : 1301], abi: stateViewAbi, functionName: "getSlot0", args: [id], blockNumber });
        return r[0];
      }
    } catch (e) { if (i > 40) throw e; }
    await sleep(100);
  }
}

const swap = (chain: "base" | "uni", pool: PoolInfo, zeroForOne: boolean, amount: bigint, limit: bigint) =>
  wallet[chain].writeContract({
    address: chain === "base" ? D.lead.swapTest : D.guarded.swapTest, abi: poolSwapTestAbi, functionName: "swap",
    args: [pool.key, { zeroForOne, amountSpecified: amount, sqrtPriceLimitX96: limit }, { takeClaims: false, settleUsingBurn: false }, pool === G ? traderData : "0x"],
    nonce: nonce[chain]++, gas: 900_000n, // fixed, so that timed transactions skip a round-trip
  });

async function mined(chain: "base" | "uni", hash: Hex) {
  const r = await receipt(pub[chain], hash, 150);
  if (chain === "uni" && r.blockNumber > seen) seen = r.blockNumber;
  if (r.status !== "success") throw new Error(`reverted: ${hash}`);
  return r;
}

const swapOf = (r: any, id: Hex) => {
  const e = parseEventLogs({ abi: poolManagerAbi, logs: r.logs, eventName: "Swap" }).find((l) => l.args.id === id);
  if (!e) throw new Error("no Swap event");
  return { amount0: e.args.amount0, amount1: e.args.amount1, fee: Number(e.args.fee), sqrtP: e.args.sqrtPriceX96 }; // amounts as the trader sees them
};
const holdOf = (r: any) => {
  const e = parseEventLogs({ abi: holdHookAbi, logs: r.logs, eventName: "HoldOpened" })[0];
  if (!e) throw new Error("no hold was opened");
  return { holdId: e.args.holdId, amount: e.args.amount, is0: e.args.currency.toLowerCase() === G.key.currency0.toLowerCase() };
};
const time = async (chain: "base" | "uni" | "lasna", blockNumber: bigint) => Number((await pub[chain].getBlock({ blockNumber })).timestamp);
const LIMITS = { down: 4295128740n, up: 1461446703485210103287273052203988822378723970341n };

async function untilUniTime(t: number) {
  while (Number((await pub.uni.getBlock({ blockTag: "latest" })).timestamp) < t) await sleep(300);
}

async function waitWarning(fromBlock: bigint, originBlock: bigint, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const logs = await pub.uni.getContractEvents({ address: hook, abi: holdHookAbi, eventName: "ReferenceSet", args: { id: G.id }, fromBlock });
      const hit = logs.find((l) => l.args.originBlock! >= originBlock);
      if (hit) return { tx: hit.transactionHash, block: hit.blockNumber, setAt: Number(hit.args.setAt), originBlock: hit.args.originBlock!.toString(), seenAtMs: Date.now() };
    } catch { /* the node was behind or busy: ask again */ }
    await sleep(150);
  }
  return null;
}

/** Find an event again by reading logs, because the next swap or warning may settle holds before we do. */
async function settlement(holdId: bigint, fromBlock: bigint) {
  for (let i = 0; i < 60; i++) {
    try {
      const logs = await pub.uni.getContractEvents({ address: hook, abi: holdHookAbi, eventName: "HoldSettled", args: { id: G.id, holdId }, fromBlock });
      if (logs[0]) return { tx: logs[0].transactionHash, refund: logs[0].args.refund!, lateFee: logs[0].args.lateFee! };
    } catch { /* ask again */ }
    await sleep(300);
  }
  throw new Error(`hold ${holdId} was not settled`);
}

const out = resolve(ROOT, a.out ?? `results/late-settlement/live-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
const meta = {
  startedAt: new Date().toISOString(), commit: execSync("git rev-parse --short HEAD", { cwd: ROOT }).toString().trim(),
  params: { loops, shockBps }, contracts: { hook, reactive: D.reactive.reactive, leadPool: D.lead.pool.id, guardedPool: G.id, controlPool: C.id },
  note: "The bot trades as soon as it sees the Base move. Amounts are in wei. Profit is valued at the Base price, in token1 of the Unichain pools.",
};
const runs: any[] = [];
const save = () => writeFileSync(out, JSON.stringify({ meta, runs }, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
console.log(`${loops} loops, ${shockBps} bps moves -> ${out}`);

for (let i = 0; i < loops; i++) {
  const run: any = { i };
  runs.push(run);
  try {
    const startBlock = await pub.uni.getBlockNumber({ cacheTime: 0 });
    const lasnaStart = await pub.lasna.getBlockNumber({ cacheTime: 0 });

    // 1. An ordinary trader sells 0.05 tETH, then next time buys.
    const userSells = i % 2 === 0;
    const userZeroForOne = userSells === ethIs0;
    const userSwap = (pool: PoolInfo) => swap("uni", pool, userZeroForOne, userSells ? -(5n * 10n ** 16n) : -(150n * 10n ** 18n), userZeroForOne ? LIMITS.down : LIMITS.up);
    const [userHashG, userHashC] = [await userSwap(G), await userSwap(C)];
    const userR = await mined("uni", userHashG);
    await mined("uni", userHashC); // the same swap, so that the bot finds the same gap in both pools
    const userHold = holdOf(userR);
    const userAt = await time("uni", userR.blockNumber);
    run.user = { tx: userR.transactionHash, at: userAt, held: userHold.amount, holdId: userHold.holdId };
    await sleep(1500); // the Base move must come after this trade

    // 2. The price moves on Base. Alternate, so it stays near the start.
    const before = await price("base", D.lead.pool.id);
    const target = movePriceBps(before, (i % 2 === 0 ? 1 : -1) * shockBps);
    const shockR = await mined("base", await swap("base", D.lead.pool, target < before, -(10n ** 30n), target));
    const sawMoveAtMs = Date.now();
    const leadAfter = swapOf(shockR, D.lead.pool.id).sqrtP;
    const ref = D.reactive.leadInverted ? invertSqrt(leadAfter) : leadAfter;

    // 3. The bot trades both pools at once. It expects to lose the whole held share (0.10%), so it stops earlier.
    const [curG, curC] = await Promise.all([price("uni", G.id), price("uni", C.id)]);
    const quote = await pub.uni.readContract({ address: hook, abi: holdHookAbi, functionName: "quoteFee", args: [G.id, ref < curG] });
    const planG = arbPlan(ref, curG, Number(quote[0]) + 1000);
    const planC = arbPlan(ref, curC, 3000);
    if (!planG.profitable || !planC.profitable) throw new Error("the move was too small for the bot");
    const hashG = await swap("uni", G, planG.zeroForOne, -(10n ** 30n), planG.limit);
    const hashC = await swap("uni", C, planC.zeroForOne, -(10n ** 30n), planC.limit);
    const warningP = waitWarning(startBlock, shockR.blockNumber, 45_000);
    const [botG, botC] = [await mined("uni", hashG), await mined("uni", hashC)];
    const [sG, sC, hold, botAt, madeAtMs] = [swapOf(botG, G.id), swapOf(botC, C.id), holdOf(botG), await time("uni", botG.blockNumber),
      await pub.uni.readContract({ address: hook, abi: holdHookAbi, functionName: "leadTimeMs", args: [shockR.blockNumber] })];
    run.move = { tx: shockR.transactionHash, block: shockR.blockNumber, madeAtMs: Number(madeAtMs), bps: gapBps(leadAfter, before), gapToOurPoolBps: gapBps(ref, curG) };

    // 4. The warning.
    const warning = await warningP;
    run.warning = warning && {
      tx: warning.tx, block: warning.block, setAt: warning.setAt, originBlock: warning.originBlock,
      loopSeconds: Math.round(warning.setAt * 10 - Number(madeAtMs) / 100) / 10, loopWallMs: warning.seenAtMs - sawMoveAtMs,
    };
    const order = (x: any) => Number(x.blockNumber ?? x.block);
    run.bot = {
      tx: botG.transactionHash, block: botG.blockNumber, at: botAt, feePaid: sG.fee, held: hold.amount, holdId: hold.holdId,
      gasUsed: botG.gasUsed, tradedBeforeWarning: warning ? order(botG) < order(warning) : null,
    };
    try {
      const pushed = await pub.lasna.getContractEvents({ address: D.reactive.reactive, abi: reactiveAbi, eventName: "ReferencePushed", fromBlock: lasnaStart });
      const hit = pushed.find((l) => l.args.originBlock === shockR.blockNumber);
      run.lasna = hit ? { tx: hit.transactionHash, block: hit.blockNumber } : null;
    } catch (e) { run.lasna = { error: String(e).slice(0, 120) }; }

    // 5. Settle when the 6 s are over.
    await untilUniTime(botAt + 7);
    const settleHash = await wallet.uni.writeContract({ address: hook, abi: holdHookAbi, functionName: "settle", args: [G.id, 10n], nonce: nonce.uni++, gas: 900_000n });
    await mined("uni", settleHash);
    const [botS, userS] = [await settlement(hold.holdId, startBlock), await settlement(userHold.holdId, startBlock)];
    run.user = { ...run.user, refund: userS.refund, lateFee: userS.lateFee, settleTx: userS.tx };
    // The Swap event doesn't include the held share, and the refund comes back, so the late fee is all that is missing.
    const grossG = profitAtRef(sG.amount0, sG.amount1, ref);
    const feeValue = hold.is0 ? -profitAtRef(-botS.lateFee, 0n, ref) : botS.lateFee;
    run.bot = { ...run.bot, refund: botS.refund, lateFee: botS.lateFee, settleTx: botS.tx, profitBeforeLateFee: grossG, profit: grossG - feeValue };
    run.control = { tx: botC.transactionHash, gasUsed: botC.gasUsed, profit: profitAtRef(sC.amount0, sC.amount1, ref) };

    // 6. Move both pools to the Base price.
    for (const pool of [G, C]) {
      const cur = await price("uni", pool.id);
      if (gapBps(cur, ref) > 0) await mined("uni", await swap("uni", pool, ref < cur, -(10n ** 30n), ref));
    }
    console.log(`loop ${i}: bot ${run.bot.tradedBeforeWarning ? "BEFORE" : "after"} the warning (${run.warning?.loopSeconds} s loop), fee ${sG.fee} pips, held ${hold.amount}, late fee ${botS.lateFee}; bot keeps ${(100 * Number(run.bot.profit) / Number(run.control.profit)).toFixed(0)}% of what it makes on the plain pool; user refunded ${(100 * Number(userS.refund) / Number(userHold.amount)).toFixed(0)}%`);
  } catch (e) {
    run.error = String(e).slice(0, 400);
    console.log(`loop ${i} failed: ${run.error}`);
    nonce.base = await pub.base.getTransactionCount({ address: account.address, blockTag: "pending" });
    nonce.uni = await pub.uni.getTransactionCount({ address: account.address, blockTag: "pending" });
  }
  save();
  await sleep(8000); // let the holds of the last step end
}
console.log("done");
