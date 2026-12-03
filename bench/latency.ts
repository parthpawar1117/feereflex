// Measures the full loop many times: Base swap -> reactive contract on Lasna -> our hook on Unichain.
//
//   node latency.ts --n 60        (from bench/; needs PRIVATE_KEY in .env, about 0.04 lREACT per loop)
//
// How each loop is timed. Everything is measured on ONE clock, this computer's, so the chains' clocks don't matter:
//   t0  we first see the Base swap in a block (its receipt)
//   t1  Unichain's pending block first shows the new reference in our hook. From here on, a new swap pays the new fee
//   t2  the Unichain block with the callback is the latest block
//   t3  Lasna's latest block first shows that our contract asked for the callback
// The result is t1 - t0. We ask every 60 ms, and every answer also needs one trip over the network. Both are saved.
// We also save the number other projects use, the Unichain block time minus the Base block time. It moves in steps of
// 1 s, and Unichain's timestamps run more than a second early (see clock-lag.ts), so it isn't a true delay.
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseAbi, parseEventLogs, type Hex } from "viem";
import { loadDotEnv, loadDeployments, makeClients, parseArgs, receipt, ROOT, rpcsFromEnv, sleep, STATE_VIEW } from "./lib/env.ts";
import { holdHookAbi } from "./lib/hold-abi.ts";
import { poolManagerAbi, poolSwapTestAbi, stateViewAbi } from "./lib/abi.ts";
import { movePriceBps } from "./lib/math.ts";

loadDotEnv();
const a = parseArgs();
const D = loadDeployments(a.deployments ?? "deployments/hold");
const pk = process.env.PRIVATE_KEY;
if (!pk || !D.reactive) throw new Error("PRIVATE_KEY or reactive.json missing");
const { pub, wallet, account } = makeClients(rpcsFromEnv(a), pk);
if (!wallet || !account) throw new Error("wallet unavailable");
const n = Number(a.n ?? 60);
const POLL_MS = 60;
const TIMEOUT_MS = 45_000;
const refsAbi = parseAbi(["function refs(bytes32 id) view returns (uint160 sqrtPriceX96, uint48 setAt, uint48 originBlock)"]);
const sentAbi = parseAbi(["function lastSentOriginBlock() view returns (uint64)"]);

/** Asks again and again, and notes when each new value was first seen. Stops when told to. */
function watch(read: () => Promise<number>) {
  const firstSeen = new Map<number, number>();
  const rtt: number[] = [];
  const state = { stop: false };
  (async () => {
    while (!state.stop) {
      const asked = Date.now();
      try {
        const value = await read();
        rtt.push(Date.now() - asked);
        if (!firstSeen.has(value)) firstSeen.set(value, Date.now());
      } catch { /* a failed read: ask again */ }
      await sleep(Math.max(0, POLL_MS - (Date.now() - asked)));
    }
  })();
  return {
    rtt, stop: () => { state.stop = true; },
    /** When a value at or above `block` was first seen. */
    at: (block: number) => { const t = [...firstSeen].filter(([v]) => v >= block).map(([, t]) => t); return t.length ? Math.min(...t) : null; },
  };
}
const ref = (blockTag: "pending" | "latest") => async () => Number((await pub.uni.readContract({ address: D.guarded.hook, abi: refsAbi, functionName: "refs", args: [D.guarded.guardedPool.id], blockTag }))[2]);

const startedAt = new Date().toISOString();
const dir = resolve(ROOT, "results", "latency");
mkdirSync(dir, { recursive: true });
const out = resolve(dir, `run-${startedAt.replace(/[:.]/g, "-")}.json`);
const meta = {
  startedAt, commit: execSync("git rev-parse --short HEAD", { cwd: ROOT }).toString().trim(), params: { n, pollMs: POLL_MS, timeoutMs: TIMEOUT_MS },
  contracts: { hook: D.guarded.hook, reactive: D.reactive.reactive, leadPool: D.lead.pool.id, guardedPool: D.guarded.guardedPool.id },
  hosts: Object.fromEntries(Object.entries(rpcsFromEnv(a)).map(([k, v]) => [k, new URL(v).host])),
};
const runs: any[] = [];
console.log(`${n} loops -> ${out}`);

const [gasMoney, react] = [await pub.base.getBalance({ address: account.address }), await pub.lasna.getBalance({ address: D.reactive.reactive })];
if (gasMoney < BigInt(n) * 10n ** 13n || react < BigInt(n) * 3n * 10n ** 16n) throw new Error(`not enough for ${n} loops: ${gasMoney} wei on Base, ${react} wei in the reactive contract`);

let nonce = await pub.base.getTransactionCount({ address: account.address, blockTag: "pending" });
for (let i = 0; i < n; i++) {
  const run: any = { i };
  runs.push(run);
  const watchers = [ref("pending"), ref("latest"), async () => Number(await pub.lasna.readContract({ address: D.reactive!.reactive, abi: sentAbi, functionName: "lastSentOriginBlock" }))].map(watch);
  const [pending, latest, lasna] = watchers;
  try {
    const before = (await pub.base.readContract({ address: STATE_VIEW[84532], abi: stateViewAbi, functionName: "getSlot0", args: [D.lead.pool.id] }))[0];
    const target = movePriceBps(before, (i % 2 === 0 ? 1 : -1) * 60);
    const hash: Hex = await wallet.base.writeContract({
      address: D.lead.swapTest, abi: poolSwapTestAbi, functionName: "swap",
      args: [D.lead.pool.key, { zeroForOne: target < before, amountSpecified: -(10n ** 30n), sqrtPriceLimitX96: target }, { takeClaims: false, settleUsingBurn: false }, "0x"], nonce: nonce++, gas: 700_000n,
    });
    const r = await receipt(pub.base, hash, 50);
    const t0 = Date.now();
    if (r.status !== "success" || !parseEventLogs({ abi: poolManagerAbi, logs: r.logs, eventName: "Swap" }).length) throw new Error("the Base swap failed");
    const block = Number(r.blockNumber);
    run.base = { tx: hash, block, seenAtMs: t0 };
    while (Date.now() < t0 + TIMEOUT_MS && (latest.at(block) === null || lasna.at(block) === null)) await sleep(50);
    const [t1, t2, t3] = [pending.at(block), latest.at(block), lasna.at(block)];
    run.delivered = t1 !== null || t2 !== null;
    run.ms = { hookKnows: t1 && t1 - t0, blockSealed: t2 && t2 - t0, seenOnLasna: t3 && t3 - t0 };
    if (t2) {
      for (let k = 0; k < 40 && !run.callback; k++) {
        try {
          const to = await pub.uni.getBlockNumber({ cacheTime: 0 });
          const logs = await pub.uni.getContractEvents({ address: D.guarded.hook, abi: holdHookAbi, eventName: "ReferenceSet", args: { id: D.guarded.guardedPool.id }, fromBlock: to - 60n, toBlock: to });
          const hit = logs.find((l) => Number(l.args.originBlock) >= block);
          const madeAtMs = Number(await pub.uni.readContract({ address: D.guarded.hook, abi: holdHookAbi, functionName: "leadTimeMs", args: [r.blockNumber] }));
          if (hit) run.callback = { tx: hit.transactionHash, block: Number(hit.blockNumber), blockTime: Number(hit.args.setAt), originBlock: Number(hit.args.originBlock), byBlockTimesMs: Number(hit.args.setAt) * 1000 - madeAtMs };
        } catch { /* ask again */ }
        if (!run.callback) await sleep(250);
      }
    }
    run.networkTripMs = Object.fromEntries((["pending", "latest", "lasna"] as const).map((k, j) => [k, [...watchers[j].rtt].sort((x, y) => x - y)[watchers[j].rtt.length >> 1]]));
    console.log(`loop ${i}: hook knows after ${run.ms.hookKnows} ms, block sealed after ${run.ms.blockSealed} ms, by block times ${run.callback?.byBlockTimesMs} ms`);
  } catch (e) {
    run.error = String(e).slice(0, 300);
    console.log(`loop ${i} failed: ${run.error}`);
    nonce = await pub.base.getTransactionCount({ address: account.address, blockTag: "pending" });
  }
  watchers.forEach((w) => w.stop());
  writeFileSync(out, JSON.stringify({ meta, runs }, null, 2) + "\n");
  await sleep(1500 + Math.random() * 3000); // a random pause, so the loops don't line up with the blocks
}
