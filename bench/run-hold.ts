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
//   node run-hold.ts --loops 12 --shock-bps 60 --bot prepared        (from bench/; needs PRIVATE_KEY in .env)
// --bot prepared: signs its trades in advance and sends them the moment it sees the Base move. Real bots do this.
// --bot ordinary: works out its trades after it sees the move, which takes about a second longer.
// Saves after every loop, and keeps loops that went wrong.
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { encodeFunctionData, parseEventLogs, type Hex } from "viem";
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
const bot = a.bot ?? "prepared";
if (bot !== "prepared" && bot !== "ordinary") throw new Error("--bot prepared|ordinary");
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

/** Public nodes are load balanced, and some are a few blocks behind. Ask again until one can answer. */
async function again<T>(read: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await read(); } catch (e) { if (i >= 60) throw e; }
    await sleep(250);
  }
}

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

const swapArgs = (pool: PoolInfo, zeroForOne: boolean, amount: bigint, limit: bigint) =>
  [pool.key, { zeroForOne, amountSpecified: amount, sqrtPriceLimitX96: limit }, { takeClaims: false, settleUsingBurn: false }, pool === G ? traderData : "0x"] as const;

/** Sign a Unichain swap now, to send it later without any other request. */
async function presign(pool: PoolInfo, zeroForOne: boolean, limit: bigint, amount = -(10n ** 30n)): Promise<Hex> {
  const fees = await again(() => pub.uni.estimateFeesPerGas());
  return account!.signTransaction({
    chainId: 1301, type: "eip1559", to: D.guarded.swapTest, gas: 900_000n, nonce: nonce.uni++,
    maxFeePerGas: fees.maxFeePerGas * 3n, maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    data: encodeFunctionData({ abi: poolSwapTestAbi, functionName: "swap", args: swapArgs(pool, zeroForOne, amount, limit) }),
  });
}

const swap = (chain: "base" | "uni", pool: PoolInfo, zeroForOne: boolean, amount: bigint, limit: bigint) =>
  wallet[chain].writeContract({
    address: chain === "base" ? D.lead.swapTest : D.guarded.swapTest, abi: poolSwapTestAbi, functionName: "swap",
    args: swapArgs(pool, zeroForOne, amount, limit),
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
const time = async (chain: "base" | "uni" | "lasna", blockNumber: bigint) => Number((await again(() => pub[chain].getBlock({ blockNumber }))).timestamp);
const LIMITS = { down: 4295128740n, up: 1461446703485210103287273052203988822378723970341n };

async function untilUniTime(t: number) {
  while (Number((await again(() => pub.uni.getBlock({ blockTag: "latest" }))).timestamp) < t) await sleep(300);
}

async function waitWarning(fromBlock: bigint, originBlock: bigint, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const logs = await pub.uni.getContractEvents({ address: hook, abi: holdHookAbi, eventName: "ReferenceSet", args: { id: G.id }, fromBlock });
      const hit = logs.find((l) => l.args.originBlock! >= originBlock);
      if (hit) return { tx: hit.transactionHash, block: hit.blockNumber, index: hit.transactionIndex, setAt: Number(hit.args.setAt), originBlock: hit.args.originBlock!.toString(), seenAtMs: Date.now() };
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
  params: { loops, shockBps, bot }, contracts: { hook, reactive: D.reactive.reactive, leadPool: D.lead.pool.id, guardedPool: G.id, controlPool: C.id },
  note: "The bot trades as soon as it sees the Base move. Amounts are in wei. Profit is valued at the Base price, in token1 of the Unichain pools.",
};
const runs: any[] = [];
const save = () => writeFileSync(out, JSON.stringify({ meta, runs }, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
console.log(`${loops} loops, ${shockBps} bps moves -> ${out}`);

for (let i = 0; i < loops; i++) {
  const run: any = { i };
  runs.push(run);
  try {
    const startBlock = await again(() => pub.uni.getBlockNumber({ cacheTime: 0 }));
    const lasnaStart = await again(() => pub.lasna.getBlockNumber({ cacheTime: 0 }));

    // The price will move on Base. Alternate the direction, so it stays near the start.
    const before = await price("base", D.lead.pool.id);
    const target = movePriceBps(before, (i % 2 === 0 ? 1 : -1) * shockBps);
    const toRef = (p: bigint) => (D.reactive!.leadInverted ? invertSqrt(p) : p);
    const planBot = async (ref: bigint) => {
      const [curG, curC] = await Promise.all([price("uni", G.id), price("uni", C.id)]);
      const quote = await again(() => pub.uni.readContract({ address: hook, abi: holdHookAbi, functionName: "quoteFee", args: [G.id, ref < curG] }));
      // It expects to lose the whole held share (0.10%) on our pool, so it stops earlier there.
      const [g, c] = [arbPlan(ref, curG, Number(quote[0]) + 1000), arbPlan(ref, curC, 3000)];
      if (!g.profitable || !c.profitable) throw new Error("the move was too small for the bot");
      return { curG, g, c };
    };

    // 1. An ordinary trader sells 0.05 tETH, then next time buys. Everything is signed before the trader's swap is sent,
    //    so the move follows about 2 s later and the trader's share is still held when the warning lands.
    const userSells = i % 2 === 0;
    const userZeroForOne = userSells === ethIs0;
    const userTx = (pool: PoolInfo) => presign(pool, userZeroForOne, userZeroForOne ? LIMITS.down : LIMITS.up, userSells ? -(5n * 10n ** 16n) : -(150n * 10n ** 18n));
    const userSigned = [await userTx(G), await userTx(C)];
    let plan = bot === "prepared" ? await planBot(toRef(target)) : null;
    const signed = plan && [await presign(G, plan.g.zeroForOne, plan.g.limit), await presign(C, plan.c.zeroForOne, plan.c.limit)];
    const send = (txs: Hex[]) => Promise.all(txs.map((serializedTransaction) => pub.uni.sendRawTransaction({ serializedTransaction })));
    const [userHashG, userHashC] = await send(userSigned);
    const [userR] = [await mined("uni", userHashG), await mined("uni", userHashC)];

    // 2. The price moves on Base.
    const shockR = await receipt(pub.base, await swap("base", D.lead.pool, target < before, -(10n ** 30n), target), 50);
    const sawMoveAtMs = Date.now();

    // 3. The bot trades both pools at once.
    let hashG: Hex, hashC: Hex;
    if (signed) [hashG, hashC] = await send(signed);
    const sentAtMs = Date.now();
    if (shockR.status !== "success") throw new Error("the Base move reverted");
    const leadAfter = swapOf(shockR, D.lead.pool.id).sqrtP;
    const ref = toRef(leadAfter);
    if (!plan) {
      plan = await planBot(ref);
      hashG = await swap("uni", G, plan.g.zeroForOne, -(10n ** 30n), plan.g.limit);
      hashC = await swap("uni", C, plan.c.zeroForOne, -(10n ** 30n), plan.c.limit);
    }
    const curG = plan.curG;
    const userHold = holdOf(userR);
    run.user = { tx: userR.transactionHash, at: await time("uni", userR.blockNumber), held: userHold.amount, holdId: userHold.holdId };
    const warningP = waitWarning(startBlock, shockR.blockNumber, 45_000);
    const [botG, botC] = [await mined("uni", hashG!), await mined("uni", hashC!)];
    const [sG, sC, hold, botAt, madeAtMs] = [swapOf(botG, G.id), swapOf(botC, C.id), holdOf(botG), await time("uni", botG.blockNumber),
      await again(() => pub.uni.readContract({ address: hook, abi: holdHookAbi, functionName: "leadTimeMs", args: [shockR.blockNumber] }))];
    run.move = { tx: shockR.transactionHash, block: shockR.blockNumber, madeAtMs: Number(madeAtMs), bps: gapBps(leadAfter, before), gapToOurPoolBps: gapBps(ref, curG) };

    // 4. The warning.
    const warning = await warningP;
    run.warning = warning && {
      tx: warning.tx, block: warning.block, index: warning.index, setAt: warning.setAt, originBlock: warning.originBlock,
      loopSeconds: Math.round(warning.setAt * 10 - Number(madeAtMs) / 100) / 10, loopWallMs: warning.seenAtMs - sawMoveAtMs,
    };
    run.bot = {
      kind: bot, answeredInMs: signed ? sentAtMs - sawMoveAtMs : null, tx: botG.transactionHash, block: botG.blockNumber, at: botAt, feePaid: sG.fee, held: hold.amount, holdId: hold.holdId,
      gasUsed: botG.gasUsed, index: botG.transactionIndex,
      // In the same block, the position decides.
      tradedBeforeWarning: warning ? botG.blockNumber < warning.block || (botG.blockNumber === warning.block && botG.transactionIndex < warning.index) : null,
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
