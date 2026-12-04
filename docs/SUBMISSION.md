# DoraHacks submission: FeeReflex

Copy-paste source for the Reactive Omni Buildathon form. Track: **Every Second Counts**. Every number comes from
[the latency test](../results/latency/README.md), [the live test](../results/late-settlement/LIVE.md) or
[the replay](../results/late-settlement/README.md).

## Name

FeeReflex

## One-liner (vision)

You can't outrun a trading bot across chains. FeeReflex lets it win, then makes it pay: a Uniswap v4 pool that holds 0.10% of each swap for 6 seconds, until Reactive Omni brings the real price.

## Links

- Repository: https://github.com/parthpawar1117/feereflex
- Demo site: https://feereflex.vercel.app
- Demo video: https://youtu.be/bIvXW9tzHtY (2:33)

## Form Q1: Deployed contract addresses, and which network (Reactive mainnet or Lasna)?

**Reactive Lasna testnet** (5318007). Origin: Base Sepolia (84532). Destination: Unichain Sepolia (1301). All source
verified on Sourcify (exact match).

- FeeReflexHoldReactive (reactive contract), Lasna: `0x88aA0E9F2DDd698B0361f1d98d250285aB8167Aa`
  https://lasna.reactscan.net/address/0x88aA0E9F2DDd698B0361f1d98d250285aB8167Aa
- FeeReflexHoldHook (Uniswap v4 hook, callback receiver), Unichain Sepolia: `0xFFB7f19b5cC66fF8DcE89451C285C6Efe4F220C4`
  https://sepolia.uniscan.xyz/address/0xFFB7f19b5cC66fF8DcE89451C285C6Efe4F220C4
- FeeReflex pool, Unichain Sepolia, PoolId `0x011f3555f2e76980767f34b5139377be46e92446613eb3e7d6ed9827c25eee32`
- Plain 0.30% pool for comparison, Unichain Sepolia, PoolId `0xd7748d1dc6412bf2ae03aa036b57ae18495a85a62bac2b6f16458520dbefa749`
- Lead pool, Base Sepolia, PoolId `0xb6dabc6044bd5958446a7528d6788f45fa2640ca9f204ab69f04bb0bfef82daa`
- Official Uniswap v4 PoolManagers: Unichain Sepolia `0x00B036B58a818B1BC34d502D3fE730Db729e62AC`, Base Sepolia `0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408`

## Form Q2: Transaction hashes showing the full loop, from origin event to callback

One loop in which the bot traded before the warning:
1. Origin, Base Sepolia, the price moves: https://sepolia.basescan.org/tx/0x58562af1b1cda873ceab7c32e43136c72cb8b8cfacb51b85160fdd770e8ca566
2. Reactive, Lasna, our contract asks for the callback: https://lasna.reactscan.net/tx/0x676005f8bbc09de4ebb8cafca54bc0a2d483518c921c0c6721fd171313b7c71a
3. Callback, Unichain Sepolia, `setReference` through Reactive's proxy: https://sepolia.uniscan.xyz/tx/0xc551a252b3b9d9fabf41261e5c1e54c01274540357603c9accda4d96f80a02a1

What it changed, all on Unichain Sepolia:
- The bot had already traded at the old price and paid 0.30%: https://sepolia.uniscan.xyz/tx/0x6044f5dda8ba52c366f59029d791791b7215a34dc4c5868149cdc30a361128fd
- After 6 s its 0.10% is taken, and an ordinary trader gets theirs back: https://sepolia.uniscan.xyz/tx/0x0e1093b043f8c52228e440585152815776ab53c06e6a7dd76e962a8cc3ea7e9c
- The next callback pays it to the LPs: https://sepolia.uniscan.xyz/tx/0x080783808439f3c241bd2e16d2ea0a27ece2d06f8db379ebba8c8d01fadb2c38

All 31 loops with every hash: https://github.com/parthpawar1117/feereflex/blob/main/results/late-settlement/LIVE.md

The 60 timed loops: https://github.com/parthpawar1117/feereflex/blob/main/results/latency/README.md

`node bench/report-hold.ts` looks all of them up again without a key: 429 checks, 0 differences.

## Form Q3: For Every Second Counts: what full-loop latency did you measure, and how?

**Median 2.1 s, 95th percentile 3.0 s, fastest 1.3 s, slowest 3.9 s**, from the Base swap until our hook on Unichain knows
the new price. 60 of 60 live loops arrived (one has no time because our script missed the moment). The true median is
between 1.9 and 2.4 s (96% interval).

From the Base swap until (median, then 95th percentile):
- Lasna shows our contract's decision: 985 ms, 1,755 ms
- **our hook on Unichain knows the new price: 2,132 ms, 2,953 ms**
- the block with the callback is final on Unichain: 3,359 ms, 4,324 ms
- the same loop by block times, origin block to callback block: 1,800 ms, 2,600 ms

**How:** `bench/latency.ts` uses one clock. It starts when our computer first sees the Base swap, then asks Unichain's pending
block every 60 ms if the hook holds the new price. From then on, a new swap pays the new fee. Each answer includes a trip over
the network (median 263 ms). We also report block times, as most projects do, but Unichain's blocks appear more than a second
after the time they carry, so that number hides part of the wait.

**Why it needs Reactive Omni:** we replayed a week of real trades with slower loops. Our design recovers about 70% of the loss
from Base price moves for any loop up to 6 s, 33% at 7 s and 8% at 8 s. All 59 loops we timed are below 4 s.

## Form Q4: Was this your first time building with Reactive? Your first smart contract?

Yes to both. This was my first time building with Reactive and my first smart contract.

## Form Q5: What was the hardest part of building with Reactive?

Events from two chains arrive in an order you don't control, and the clocks of the chains don't agree. Three cases:
1. A bot's trade on Unichain can reach our reactive contract before the Base move that caused it. The gap then looks closed, so
   the contract would send nothing, although the hook still needs the price to charge the bot. The contract now remembers our
   pool's price from before the last few seconds of trades.
2. To charge a trade afterwards, the hook must know if a Base price existed when the trade happened. `LogRecord` has no
   timestamp, so we calculate it from Base's fixed 200 ms blocks. Then we found that Unichain's blocks appear more than a
   second after the time they carry, and had to allow for it.
3. Callbacks are separate transactions that can land out of order, so the hook keeps only newer prices.

## Description (DoraHacks page)

**Video (2:33):** https://youtu.be/bIvXW9tzHtY
**Live demo, no wallet needed:** https://feereflex.vercel.app
**Code and every transaction:** https://github.com/parthpawar1117/feereflex

## Bots win the race. They still pay.

On 1 December 2026 at 22:37 UTC, the ETH price moved on Base. The same pair on Unichain still offered the old price. About 1.4 seconds later, one trade took $9.84 from the people who funded that pool. It paid the usual 0.05% fee: https://uniscan.xyz/tx/0x8bd03e25718546f56bb06c0402035b76841de687b55b632250784d21442a5b96

**You can't outrun that bot. So we stopped trying.** FeeReflex lets the bot win the race and charges it afterwards.

## Why a faster warning can't fix this

In the real pool we studied, the median losing trade came 0.4 seconds after the Base move. A cross-chain warning takes about 2 seconds. We know, because our first version was only a warning: in a replay of real trades it recovered about 2% of the loss. We published that failure and changed the design.

## How FeeReflex works

1. Every swap leaves 0.10% in the hook for 6 seconds.
2. A reactive contract on Lasna watches the Base pool and sends the price that matters to our hook on Unichain.
3. A swap that used an older price pays the fee it skipped out of that 0.10%, and the LPs get it. The rest is refunded.

There is no server, bot or price key of ours in between, and nobody can change the settings.

## The proof

- **Speed:** 60 of 60 live loops arrived. Median 2.1 s, slowest 3.9 s of the 59 we could time, all inside the 6 s hold.
- **Live:** our own bot beat the warning in 25 of 25 loops and lost its whole held share in all 25. It kept 25% (median) of what it made on a plain pool. 30 of 31 ordinary traders got everything back. The other one had swapped less than a second before the move.
- **Real trades:** we committed the rules, then downloaded a week with 90,990 real swaps from Unichain's 0.05% ETH/USDC pool, then ran the test once. It recovers 75.9% of the loss from Base moves as planned (95% interval 72.5% to 78.6%), and 69.2% (67.5% to 70.6%) after we corrected Unichain's clock.
- **Cost:** we estimate that a week of warnings for that pool costs about $24 and gets back $143 of the $189 lost. A pool with about a sixth of its liquidity breaks even. Gas comes from our testnet loops and prices from the mainnets.

## Why it needs Reactive Omni

In our replay we kept the design and the trades and changed only the loop time: at 2 seconds the design recovers 69% of the loss, at 8 seconds 8%. The price has to arrive before the hold ends. Omni is what makes a 6-second hold long enough.

## The two hardest questions

**"Isn't the hold Hikae's idea?"** Yes, Hikae had it first, and holds 1%. The open question was how little you can hold and still make bots pay. Our answer is 0.10%: on a $10,000 swap, $10 waits for 6 seconds instead of $100. We chose that size on one week of real trades and tested it on another, where 99.5% of the trades that took nothing from LPs got everything back. The price of a smaller hold is that it recovers less from very large moves.

**"Didn't you only catch your own bot?"** Live, yes, and we built it to beat us: it signs its trades in advance and sends them the moment it sees the Base swap. The replay is the other half. It uses the trades real bots made on Unichain mainnet that week. It can't show how they would adapt.

## Under the hood

**Integration.** The reactive contract decides. It keeps both prices, sends only moves that matter, corrects a price that moved
back, and handles a bot's trade that it sees before the Base move. The hook checks Reactive's proxy and the injected sender. LPs
are paid only inside Reactive's callback, so a bot can't add liquidity and collect its own late fee in one transaction.

**Who it's for.** People who fund a pool and don't watch it, when the price of their pair is set somewhere else first. Researchers call their loss loss-versus-rebalancing (Milionis et al., 2022, arXiv 2208.06046). In many of the largest Uniswap pools it is bigger than the fees they earn (Fritsch and Canidio, 2024, arXiv 2404.05803).

**How it compares.** Lagless, Tremor, Parallax and Hikae also protect LPs in this track. In the first three, a bot that trades before the warning pays only the base fee, as their own READMEs say. In none of the four repositories did we find a test on real trades.

**Craft.** 130 contract tests against a real PoolManager. We broke 69 safety guards one at a time: the tests caught 64 at first, and all 69 after we added 5 tests. Also 34 analysis tests, verified source, a threat model,
eight lessons in docs/learn, and a demo page that needs no wallet.

**For the Reactive team.** Four feature requests from problems we hit, here: https://github.com/parthpawar1117/feereflex/blob/main/docs/REACTIVE.md

**Honest limits.** Testnet only, not audited, no real users, nothing of ours on mainnet. A 0.10% hold can't recover much of a 2% move. Every trader waits about
6 seconds for 0.10% of their swap and uses about 97,000 more gas. Very small pools can't pay for the warnings. Real bots
would adapt. Swap spam could drain the reactive contract's REACT; holds are then refunded and the pool is a normal 0.30% pool.

## Tags

Reactive Network · Uniswap v4 · Hooks · DeFi · LVR · Cross-chain · Unichain · Base
