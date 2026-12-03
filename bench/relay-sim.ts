// REHEARSAL ONLY. A local stand-in for Reactive Network, so the full pipeline (deploy scripts,
// reactive contract, hook, benchmark, summary) can be exercised on anvil forks before spending
// testnet funds. It never touches a public network: it refuses non-local RPC URLs.
//
// What it does, mirroring Reactive:
//   1. watches the forked Base PoolManager (lead pool Swaps) and Unichain PoolManager / hook;
//   2. after --react-delay-ms, calls FeeReflexReactive.react(log) on the Lasna fork, impersonating
//      the system contract 0x8888... (the real reactive contract code runs, decisions included);
//   3. for every ReferencePushed it emits, after --callback-delay-ms, calls hook.setReference on the
//      Unichain fork impersonating the callback proxy, with the first argument set to the reactive
//      contract's address (what the real proxy injects).
//
//   node relay-sim.ts --deployments deployments/local-fork --react-delay-ms 1000 --callback-delay-ms 1000
import { createWalletClient, http, parseEventLogs, type Address, type Hex, type Log } from "viem";
import { loadDeployments, parseArgs, rpcsFromEnv, makeClients, makeChain, sleep, receipt } from "./lib/env.ts";
import { hookAbi, poolManagerAbi, reactiveAbi } from "./lib/abi.ts";

const a = parseArgs();
const rpcs = rpcsFromEnv(a);
for (const u of Object.values(rpcs))
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(u)) throw new Error(`relay-sim only runs against local forks, got ${u}`);
const D = loadDeployments(a.deployments ?? "deployments/local-fork");
if (!D.reactive) throw new Error("reactive.json missing");
const reactDelay = Number(a["react-delay-ms"] ?? 1000);
const callbackDelay = Number(a["callback-delay-ms"] ?? 1000);
const { pub } = makeClients(rpcs);
const SYSTEM: Address = "0x8888888888888888888888888888888888888888";
const RC = D.reactive.reactive;

async function impersonate(client: any, addr: Address) {
  await client.request({ method: "anvil_impersonateAccount", params: [addr] });
  await client.request({ method: "anvil_setBalance", params: [addr, "0x56BC75E2D63100000"] });
}
await impersonate(pub.lasna, SYSTEM);
await impersonate(pub.uni, D.guarded.callbackProxy);
const asSystem = createWalletClient({ account: SYSTEM, chain: makeChain(5318007, "lasna-fork", rpcs.lasna), transport: http(rpcs.lasna) });
const asProxy = createWalletClient({ account: D.guarded.callbackProxy, chain: makeChain(1301, "uni-fork", rpcs.uni), transport: http(rpcs.uni) });

const u256 = (h?: Hex) => (h ? BigInt(h) : 0n);
function toLogRecord(chainId: number, l: Log) {
  const t = l.topics;
  return {
    chainId: BigInt(chainId),
    contractAddress: l.address,
    topic0: u256(t[0]),
    topic1: u256(t[1]),
    topic2: u256(t[2]),
    topic3: u256(t[3]),
    data: l.data,
    blockNumber: l.blockNumber!,
    opCode: BigInt(0xa0 + t.length), // LOG0..LOG4
    blockHash: u256(l.blockHash!),
    txHash: u256(l.transactionHash!),
    logIndex: BigInt(l.logIndex!),
  };
}

type Item = { due: number; chainId: number; log: Log };
const reactQueue: Item[] = [];
const callbackQueue: { due: number; ref: bigint; originBlock: bigint; reactTs: bigint }[] = [];
let stats = { reacted: 0, callbacks: 0, failed: 0 };

async function watch(client: any, chainId: number, address: Address, abi: any, eventName: string, args: any) {
  let from = (await client.getBlockNumber()) + 1n;
  for (;;) {
    try {
      const latest = await client.getBlockNumber();
      if (latest >= from) {
        const logs = await client.getContractEvents({ address, abi, eventName, args, fromBlock: from, toBlock: latest });
        for (const l of logs) reactQueue.push({ due: Date.now() + reactDelay, chainId, log: l });
        from = latest + 1n;
      }
    } catch (e) {
      console.error("watch error", String(e).slice(0, 120));
    }
    await sleep(100);
  }
}

async function reactLoop() {
  for (;;) {
    const item = reactQueue.shift();
    if (!item) { await sleep(20); continue; }
    await sleep(Math.max(0, item.due - Date.now()));
    try {
      const hash = await asSystem.writeContract({ address: RC, abi: reactiveAbi, functionName: "react", args: [toLogRecord(item.chainId, item.log)], gas: 1_500_000n });
      const r = await receipt(pub.lasna, hash, 50);
      stats.reacted++;
      if (r.status !== "success") { stats.failed++; console.error("react reverted", hash); continue; }
      const blk = await pub.lasna.getBlock({ blockNumber: r.blockNumber });
      for (const ev of parseEventLogs({ abi: reactiveAbi, logs: r.logs, eventName: "ReferencePushed" }))
        callbackQueue.push({ due: Date.now() + callbackDelay, ref: ev.args.refSqrtPriceX96, originBlock: ev.args.originBlock, reactTs: blk.timestamp });
    } catch (e) {
      stats.failed++;
      console.error("react failed", String(e).slice(0, 200));
    }
  }
}

async function callbackLoop() {
  for (;;) {
    const c = callbackQueue.shift();
    if (!c) { await sleep(20); continue; }
    await sleep(Math.max(0, c.due - Date.now()));
    try {
      const hash = await asProxy.writeContract({
        address: D.guarded.hook,
        abi: hookAbi,
        functionName: "setReference",
        args: [RC, D.guarded.guardedPool.id, c.ref, c.originBlock, c.reactTs], // first arg = what the proxy injects
        gas: BigInt(a["callback-gas"] ?? 300_000),
      });
      const r = await receipt(pub.uni, hash, 50);
      stats.callbacks++;
      if (r.status !== "success") { stats.failed++; console.error("callback reverted", hash); }
    } catch (e) {
      stats.failed++;
      console.error("callback failed", String(e).slice(0, 200));
    }
  }
}

console.log(`relay-sim: react delay ${reactDelay} ms, callback delay ${callbackDelay} ms (stand-in for Reactive; local forks only)`);
watch(pub.base, D.lead.chainId, D.lead.poolManager, poolManagerAbi, "Swap", { id: D.lead.pool.id });
watch(pub.uni, D.guarded.chainId, D.guarded.poolManager, poolManagerAbi, "Swap", { id: D.guarded.guardedPool.id });
watch(pub.uni, D.guarded.chainId, D.guarded.hook, hookAbi, "ReferenceSet", { id: D.guarded.guardedPool.id });
reactLoop();
callbackLoop();
setInterval(() => console.log(`relay-sim: reacted ${stats.reacted}, callbacks ${stats.callbacks}, failed ${stats.failed}`), 15_000);
