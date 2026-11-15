> **Single loop, run before the benchmark fix.** Used only for its transaction hashes, latency and delivery (all re-verified). Its savings figure (79.3%) was produced by the pre-fix clean-up code and is not cited anywhere. Current results: SUMMARY-live-corrected-final.md and docs/RESULTS.md.

# FeeReflex benchmark: live-first-loop


Source: `live-first-loop-2026-11-15T13-47-36-784Z.json` · commit `e5246f7` · started 2026-11-15T13:47:37.879Z · 1 loops · shock ±200 bps · Swap event sign convention detected: swapper

## Full-loop latency (lead swap on Base → reference stored by the hook on Unichain)

Delivered: **1/1** loops.

| Measure | n | min | p50 | p95 | max |
|---|---|---|---|---|---|
| Wall clock: origin receipt seen → callback seen (ms) | 1 | 4732 | 4732 | 4732 | 4732 |
| Chain timestamps: origin block → callback block (s, 1 s resolution) | 1 | 4 | 4 | 4 | 4 |
| Origin block → Lasna react tx (s) | 1 | 1 | 1 | 1 | 1 |

Wall-clock figures include RPC polling (every 250 ms), so they are an upper bound on the true loop time.

## LP savings vs arbitrageur speed

After each shock, a rational arbitrageur trades the guarded pool and an identical plain 0.30% control pool after the same delay, then keeps trading both until neither is profitable. Extraction = arbitrageur profit valued at the true (lead) price, which is exactly what LPs lose.

**Headline metric is the conservative one:** a loop where the arbitrageur lost money on the guarded pool counts as 0 extraction, not as a gain for LPs. "Delay" is when the benchmark bot *sends* its trade after seeing the origin receipt over a public RPC; the trade executes about a Unichain block later.

| Arb send delay | loops | arb paid FeeReflex fee | arb lost money | extracted from control | extracted from guarded | LP loss reduction (conservative) | raw |
|---|---|---|---|---|---|---|---|
| 5000 ms | 1 | 1/1 | 0/1 | 22.44 | 4.65 | **79.3%** | 79.3% |
| **all** | 1 | 1/1 | 0/1 | 22.44 | 4.65 | **79.3%** | 79.3% |

Amounts are test-token units (token1 of the guarded pool), valued at the lead pool's post-shock price.

## Gas per transaction (from receipts)

| Transaction | n | p50 | max |
|---|---|---|---|
| Base: lead-pool shock swap (benchmark's own trade) | 1 | 133,563 | 133,563 |
| Lasna: react() that requested the callback | 1 | 156,310 | 156,310 |
| Unichain: callback tx (setReference via proxy) | 1 | 97,963 | 97,963 |
| Unichain: arb swap, guarded pool (incl. hook beforeSwap) | 1 | 148,213 | 148,213 |
| Unichain: arb swap, control pool (no hook) | 1 | 134,068 | 134,068 |

Hook overhead per swap (guarded p50 − control p50): **14,145 gas**.

## Every loop

| # | delay | origin (Base) | react (Lasna) | callback (Unichain) | loop ms | guarded arb fee | control arb fee |
|---|---|---|---|---|---|---|---|
| 0 | 5000 | [0x2e2cb5b9…](https://sepolia.basescan.org/tx/0x2e2cb5b9393511471bd92d229495140ba3edb858da92add708bd88dfb2fc6211) | [0xde5e9840…](https://lasna.reactscan.net/tx/0xde5e984017c9797c14b379acf076c0826c120786e88a751216c828eb37fda300) | [0x7a9dba52…](https://sepolia.uniscan.xyz/tx/0x7a9dba5261d9166229f8112d848a087f1379b6bf27786f2e4fe65872aebdc3ae) | 4732 | 13440 | 3000 |
