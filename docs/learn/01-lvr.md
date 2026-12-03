# Lesson 1: The problem. Why LPs lose money to stale prices

## A pool is a vending machine with a price that only moves when someone trades

A Uniswap pool holds two tokens, say ETH and USDC. Its price is whatever ratio its balances imply.
It has **no idea** what ETH costs anywhere else. The price only changes when someone swaps against it.

So when ETH jumps from $3,000 to $3,030 on another exchange, our pool still sells ETH at $3,000.

## The arbitrageur's free lunch

An arbitrageur notices the gap and:

1. buys ETH from our pool at about $3,000,
2. sells it elsewhere at $3,030,
3. keeps the ~1% difference (minus the pool's 0.30% fee).

They keep buying until our pool's price has caught up. Every dollar they earn came out of the LPs:
the LPs sold ETH for less than it was worth at that moment.

> **LVR (loss-versus-rebalancing)** is the name for exactly this: the value LPs lose compared to
> someone who rebalanced the same portfolio at the true market price. It's a well-studied result in
> DeFi research and one of the main reasons passive liquidity providing is often unprofitable.

## Why the normal fee doesn't fix it

The pool's 0.30% fee is the same for everyone. On a 1% gap the arbitrageur keeps roughly 0.70% and
LPs get 0.30% back. The bigger and faster the price move, the worse the deal for LPs.

A smarter pool would charge **more** exactly when it knows its price is stale, and only to the trades
exploiting that staleness. That needs two things:

1. **Knowing the true price, fast.** Our pool can't see other chains on its own.
2. **Changing the fee per swap.** Older Uniswap versions can't; v4 hooks can (lesson 2).

Point 1 is where Reactive Network comes in (lesson 3).

## Why speed is the whole game

Arbitrageurs act within seconds. If our pool learns the true price 7 seconds late (the old Reactive
Network block time), the arbitrage already happened. With Reactive Omni (~1 s blocks) the full loop
is about 2–3 seconds. That beats a bot on public RPCs, like the one in our benchmark. It doesn't beat
most real ones: we replayed a week of real trades, and half of the losing trades came within 0.4 s of
the Base move ([results](../RESULTS.md)). That's why this project belongs in the **Every Second
Counts** track, and why we measure what each fraction of a second is worth.

## Check yourself

1. ETH moves from $2,000 to $2,050 elsewhere. Our pool's fee is 0.30%. Roughly what does an
   arbitrageur earn per ETH, and who pays for it?
2. Why can't the pool just look up the real price itself?
3. Why would a 7-second delay make FeeReflex nearly useless?

<details><summary>Answers</summary>

1. The gap is 2.5%. After the 0.30% fee, about 2.2%, roughly $44 per ETH, paid by the LPs.
2. A smart contract only sees its own chain's state, and only when a transaction runs. It can't
   fetch outside data by itself.
3. Arbitrageurs would close the gap within those 7 seconds, before the higher fee arrives.
</details>
