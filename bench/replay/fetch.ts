// Downloads every swap of the two mainnet pools named in docs/EVALUATION-PLAN.md from public RPC
// nodes. Read-only: no key, no wallet, no transactions.
//
//   node replay/fetch.ts base        (from bench/)
//   node replay/fetch.ts unichain
//   node replay/fetch.ts unichain-30bps
//   add --week=2026-11-19 for the week in docs/EVALUATION-PLAN-3.md
//
// Each chunk of blocks is saved to its own file in data/, so a run that stops can be started again
// and continues where it left off. analyze.ts reads the chunks.
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, END, START } from "./data.ts";

const WARMUP_START = START - 3_600_000; // one hour before the window
const WINDOW_END = END;
const PAUSE_MS = 200;

const CHAINS = {
  base: {
    rpc: "https://base-rpc.publicnode.com",
    blockMs: 200,
    chunk: 2000,
    address: "0xd0b53D9277642d899DF5C87A3966A349A798F224",
    // Swap(address,address,int256,int256,uint160,uint128,int24)
    topics: ["0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67"],
  },
  unichain: {
    rpc: "https://mainnet.unichain.org",
    blockMs: 1000,
    chunk: 1000,
    address: "0x1F98400000000000000000000000000000000004",
    topics: [
      // Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24), then our PoolId
      "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
      "0x3258f413c7a88cda2fa8709a589d221a80f6574f63df5a5b6774485d8acc39d9",
    ],
  },
  // Second study: docs/EVALUATION-PLAN-2.md
  "unichain-30bps": {
    rpc: "https://mainnet.unichain.org",
    blockMs: 1000,
    chunk: 1000,
    address: "0x1F98400000000000000000000000000000000004",
    topics: [
      "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
      "0x25939956ef14a098d95051d86c75890cfd623a9eeba055e46d8dd9135980b37c",
    ],
  },
} as const;

const name = process.argv[2] as keyof typeof CHAINS;
const chain = CHAINS[name];
if (!chain) throw new Error("usage: node replay/fetch.ts base|unichain|unichain-30bps");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rpc(method: string, params: unknown[]): Promise<any> {
  let last = "";
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt) await sleep(Math.min(60_000, 1000 * 2 ** attempt));
    try {
      const res = await fetch(chain.rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(30_000),
      });
      const body = await res.json();
      if (res.ok && body.result != null) return body.result;
      last = `HTTP ${res.status} ${JSON.stringify(body.error)}`;
    } catch (e) {
      last = String(e);
    }
  }
  throw new Error(`${method} failed after 8 attempts: ${last}`);
}

/** Block time in ms. Base also reports `timestampMs`, because it makes five blocks a second. */
async function blockMs(n: number): Promise<number> {
  const b = await rpc("eth_getBlockByNumber", ["0x" + n.toString(16), false]);
  return b.timestampMs ? Number(b.timestampMs) : Number(b.timestamp) * 1000;
}

/** First block at or after `t`, found by binary search so that no block schedule is assumed. */
async function firstBlockAt(t: number): Promise<number> {
  let hi = Number(await rpc("eth_blockNumber", []));
  let lo = hi - Math.ceil(((await blockMs(hi)) - t) / chain.blockMs) - 20_000;
  if ((await blockMs(lo)) >= t) throw new Error("search range starts after the target time");
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((await blockMs(mid)) >= t) hi = mid;
    else lo = mid;
  }
  return hi;
}

const dir = dataDir(name);
mkdirSync(dir, { recursive: true });

const first = await firstBlockAt(WARMUP_START);
const end = await firstBlockAt(WINDOW_END); // exclusive

// One clock anchor per day, so the analysis can check the block schedule instead of trusting it.
const anchors: { block: number; ms: number }[] = [];
for (let i = 0; i <= 7; i++) {
  const block = Math.min(end, first + Math.round((i * 86_400_000) / chain.blockMs));
  anchors.push({ block, ms: await blockMs(block) });
}
writeFileSync(join(dir, "meta.json"), JSON.stringify({ chain: name, rpc: chain.rpc, address: chain.address, topics: chain.topics, first, end, blockMs: chain.blockMs, anchors }, null, 2));
console.log(name, "blocks", first, "to", end - 1, "chunks", Math.ceil((end - first) / chain.chunk));

let total = 0;
for (let from = first, i = 0; from < end; from += chain.chunk, i++) {
  const file = join(dir, `${from}.json`);
  if (existsSync(file)) continue;
  const to = Math.min(end, from + chain.chunk) - 1;
  const logs = await rpc("eth_getLogs", [
    { address: chain.address, topics: chain.topics, fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16) },
  ]);
  if (!Array.isArray(logs)) throw new Error(`unexpected reply for block ${from}`);
  // Write, then rename: a file that exists is always complete.
  writeFileSync(file + ".tmp", JSON.stringify(logs.map((l: any) => [Number(l.blockNumber), Number(l.logIndex), l.transactionHash, l.data])));
  renameSync(file + ".tmp", file);
  total += logs.length;
  if (i % 50 === 0) console.log(new Date().toISOString(), name, "chunk", i, "swaps this run", total);
  await sleep(PAUSE_MS);
}
console.log("done", name, total);
