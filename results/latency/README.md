# How fast is the full loop, and why does it have to be?

**60 of 60 warnings arrived. Our hook on Unichain knew the new Base price after a median of 2.1 s, and after
3.9 s in the slowest loop.** The design works up to 6 s and stops working after that. So the loop has to be this fast, and it is.

## The numbers

One loop is: a swap on Base Sepolia → our reactive contract on Lasna decides → Reactive calls our hook on Unichain Sepolia.

| Base swap → … (59 loops) | Median | 95th percentile | Fastest | Slowest |
|---|---|---|---|---|
| **our hook on Unichain knows the new price** | 2,132 ms | 2,953 ms | 1,320 ms | 3,941 ms |
| the block with the callback is final on Unichain | 3,359 ms | 4,324 ms | 2,351 ms | 4,530 ms |
| Lasna's public node shows our contract's decision | 985 ms | 1,755 ms | 430 ms | 2,042 ms |
| by block times, as others report it (1 s steps) | 1,800 ms | 2,600 ms | 1,000 ms | 2,800 ms |

- The true median is between 1.9 s and 2.4 s (96% interval).
- 1 of the 60 loops has no time in this table, because our script missed the moment in the pending block. Its warning arrived.

## Why does this need Reactive Omni?

We replayed a week of real trades (19 to 25 November 2026) with loops of different speeds. This is the share of the LP loss from
Base price moves that is recovered in the 0.05% pool, with Unichain's clock corrected by 1 s:

| Full loop | With our 0.10% hold for 6 s | Without the hold |
|---|---|---|
| 1 s | 72% (70 to 74%) | 32% (29 to 36%) |
| 2 s | 69% (68 to 71%) | 4% (2 to 8%) |
| 4 s | 69% (68 to 71%) | 3% (1 to 6%) |
| 6 s | 70% (68 to 71%) | 3% (2 to 7%) |
| 7 s | 33% (30 to 36%) | 4% (2 to 7%) |
| 8 s | 8% (5 to 11%) | 5% (3 to 8%) |
| 10 s | 7% (5 to 11%) | 7% (4 to 10%) |

- **Between 6 s and 8 s it falls off a cliff.** The hold ends before the price arrives, and everybody gets their money back,
  bots included. Every loop we measured is on the right side of it.
- **A slower network would need a longer hold.** That means keeping every trader's money longer. The fast loop is what makes 6 s enough.
- **No single chain can do this.** Unichain can't see a Base price, and this needs no server, no bot and no key that has to stay online.
- The table is extra analysis, done after the planned test: [speed.json](../late-settlement/speed.json), made by `bench/replay/hold-speed.ts`.

## How we measured it

[bench/latency.ts](../../bench/latency.ts) moves the price on Base and then asks three questions again and again, every 60 ms:

1. Does Unichain's **pending block** show the new price in our hook? From then on, a new swap pays the new fee.
2. Does the latest Unichain block show it?
3. Does Lasna show that our contract asked for the callback?

**Everything is timed on one clock**, the clock of the computer that runs the script, from the moment it first sees the Base swap. Block
timestamps aren't good enough for this: Unichain's move in steps of 1 s, and its blocks appear more than a second after the
time they carry ([bench/clock-lag.ts](../../bench/clock-lag.ts)). That is why the last line of the table looks faster than the first. We
show it because other projects measure it that way.

## Limits

- Testnets, public nodes, one computer in India, one night. Each answer includes a trip over the network (median 263 ms).
- The speed is Reactive's, not ours. Everyone who uses the same network gets about the same loop. What we add is a design that
  works at this speed, and the number that says how fast it has to be.
- The loop isn't faster than the best bots. It doesn't have to be, because the hook charges them afterwards: [live test](../late-settlement/LIVE.md).

## Check it yourself

- Every loop with its transactions: [run-2026-12-03T19-42-18-157Z.json](run-2026-12-03T19-42-18-157Z.json). An earlier run stopped after 6 loops because our wallet ran out of test ETH. It is here too.
- `node bench/report-hold.ts` looks up every transaction again and needs no key. `node bench/latency.ts --n 60` runs it again and needs a testnet key.
