// Loads configuration: .env (never printed), deployment JSONs, RPC clients for the three chains.
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, defineChain, http, type Hex, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Minimal .env loader: KEY=value lines, existing environment variables win. */
export function loadDotEnv(): void {
  const p = resolve(ROOT, ".env");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
  }
}

/** --key value / --key=value / --flag */
export function parseArgs(argv = process.argv.slice(2)): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
    else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = "true";
  }
  return out;
}

export type PoolKey = {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
};
export type PoolInfo = { key: PoolKey; id: Hex };

export type Deployments = {
  lead: { chainId: number; poolManager: Address; swapTest: Address; token0Symbol: string; pool: PoolInfo };
  guarded: {
    chainId: number;
    poolManager: Address;
    swapTest: Address;
    callbackProxy: Address;
    hook: Address;
    refTtl: number;
    token0Symbol: string;
    guardedPool: PoolInfo;
    controlPool: PoolInfo;
  };
  reactive: { chainId: number; reactive: Address; leadInverted: boolean } | null;
};

function pool(j: any): PoolInfo {
  return {
    key: {
      currency0: j.currency0,
      currency1: j.currency1,
      fee: Number(j.fee),
      tickSpacing: Number(j.tickSpacing),
      hooks: j.hooks,
    },
    id: j.poolId,
  };
}

export function loadDeployments(dir: string): Deployments {
  const read = (f: string) => JSON.parse(readFileSync(resolve(ROOT, dir, f), "utf8"));
  const l = read("lead.json");
  const g = read("guarded.json");
  const r = existsSync(resolve(ROOT, dir, "reactive.json")) ? read("reactive.json") : null;
  return {
    lead: {
      chainId: Number(l.chainId),
      poolManager: l.poolManager,
      swapTest: l.swapTest,
      token0Symbol: l.token0Symbol,
      pool: pool(l.leadPool),
    },
    guarded: {
      chainId: Number(g.chainId),
      poolManager: g.poolManager,
      swapTest: g.swapTest,
      callbackProxy: g.callbackProxy,
      hook: g.hook,
      refTtl: Number(g.refTtl),
      token0Symbol: g.token0Symbol,
      guardedPool: pool(g.guardedPool),
      controlPool: pool(g.controlPool),
    },
    reactive: r ? { chainId: Number(r.chainId), reactive: r.reactive, leadInverted: Boolean(r.leadInverted) } : null,
  };
}

// v4 StateView: read-only lens over PoolManager storage (https://developers.uniswap.org v4 deployments)
export const STATE_VIEW: Record<number, Address> = {
  84532: "0x571291b572ed32ce6751a2cb2486ebee8defb9b4",
  1301: "0xc199f1072a74d4e905aba1a84d9a45e2546b6222",
};

export function makeChain(id: number, name: string, rpc: string) {
  return defineChain({
    id,
    name,
    nativeCurrency: { name: "ETH", symbol: id === 5318007 ? "lREACT" : "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  });
}

export type Rpcs = { base: string; uni: string; lasna: string };

export function rpcsFromEnv(a: Record<string, string>): Rpcs {
  return {
    base: a["base-rpc"] ?? process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org",
    uni: a["uni-rpc"] ?? process.env.UNICHAIN_SEPOLIA_RPC ?? "https://sepolia.unichain.org",
    lasna: a["lasna-rpc"] ?? process.env.LASNA_RPC ?? "https://lasna-rpc.rnk.dev/",
  };
}

export function makeClients(rpcs: Rpcs, privateKey?: string) {
  const base = makeChain(84532, "Base Sepolia", rpcs.base);
  const uni = makeChain(1301, "Unichain Sepolia", rpcs.uni);
  const lasna = makeChain(5318007, "Reactive Lasna", rpcs.lasna);
  const pub = {
    base: createPublicClient({ chain: base, transport: http(rpcs.base) }),
    uni: createPublicClient({ chain: uni, transport: http(rpcs.uni) }),
    lasna: createPublicClient({ chain: lasna, transport: http(rpcs.lasna) }),
  };
  if (!privateKey) return { pub, wallet: null, account: null };
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) throw new Error("PRIVATE_KEY must be 0x + 64 hex chars");
  const account = privateKeyToAccount(privateKey as Hex);
  const wallet = {
    base: createWalletClient({ account, chain: base, transport: http(rpcs.base) }),
    uni: createWalletClient({ account, chain: uni, transport: http(rpcs.uni) }),
  };
  return { pub, wallet, account };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Poll eth_getTransactionReceipt directly. viem's waitForTransactionReceipt waits for a NEW block
 * before looking, which never comes on an auto-mining fork and adds up to one block of delay on a
 * live chain, both bad for a latency benchmark.
 */
export async function receipt(client: any, hash: `0x${string}`, pollMs = 100, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await client.getTransactionReceipt({ hash });
      if (r) return r;
    } catch {
      // not mined yet (viem throws TransactionReceiptNotFoundError)
    }
    await sleep(pollMs);
  }
  throw new Error(`receipt timeout for ${hash}`);
}
