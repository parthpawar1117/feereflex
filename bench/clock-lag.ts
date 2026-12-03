// How long after its own timestamp does each chain show a block? Read-only, about 30 s.
//   node clock-lag.ts [testnet|mainnet]        (from bench/)
// The hook compares the time of a Unichain swap with the time of a Base price, so this difference matters.
// It includes the network delay to this computer, which is about the same for both chains.
const NETS = {
  testnet: ["https://sepolia.base.org", "https://sepolia.unichain.org"],
  mainnet: ["https://base-rpc.publicnode.com", "https://mainnet.unichain.org"],
};
const net = (process.argv[2] ?? "testnet") as keyof typeof NETS;

async function lag(url: string) {
  const out: number[] = [];
  let last = "";
  for (const end = Date.now() + 30_000; Date.now() < end; await new Promise((r) => setTimeout(r, 60))) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBlockByNumber", params: ["latest", false] }) });
      const b = (await res.json()).result;
      if (!b || b.number === last) continue;
      if (last) out.push(Date.now() - (b.timestampMs ? Number(b.timestampMs) : Number(b.timestamp) * 1000));
      last = b.number;
    } catch { /* skip this read */ }
  }
  out.sort((x, y) => x - y);
  return { blocks: out.length, medianMs: out[out.length >> 1], minMs: out[0], maxMs: out.at(-1) };
}
const [base, unichain] = await Promise.all(NETS[net].map(lag));
console.log(net, { base, unichain, unichainBehindBaseMs: unichain.medianMs - base.medianMs });
