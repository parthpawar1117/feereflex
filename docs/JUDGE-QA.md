# Likely judge questions, with answers

"Live" means our own pools and bot on testnets ([latency](../results/latency/README.md), [live test](../results/late-settlement/LIVE.md)).
"Replay" means real past trades on mainnet ([results](../results/late-settlement/README.md)).

### The hardest questions

**Real bots are faster than 2 seconds. Does this help anyone?**
Yes, in the replay. The bot trades first, but 0.10% of its trade stays in the hook for 6 s. When the Base price arrives, the
hook takes the fee the bot skipped. At a 2 s loop that recovers 69% of the loss from Base moves in the 0.05% pool. Without the
hold it is 4%.

**Hikae already holds back part of a swap. What is new?**
The idea is theirs and we say so. They hold 1%. We asked how small it can be, sized it on one week of real trades and tested it
on another week, planned in advance. The answer is 0.10%. Theirs can charge larger moves, and ours asks ten times less from
every trader.

**Isn't your loop as fast as everyone else's?**
Yes. We all use the same network. What we add is 60 loops with every leg timed on one clock, and the number that says how fast
the loop has to be: under 6 s.

**Why should traders accept the hold?**
They get 0.10% of the swap about 6 s later. In the replay, 99.5% of the trades that took nothing from LPs got all of it back, and
the cost was 0.06 bps of the volume. Some traders may still avoid such a pool. We can't measure that in a replay.

**Your first version failed. Why should we trust this one?**
We published the failure before we had a fix. The new test had its rules, its week and the wording of each claim committed before
we downloaded the data (`03f44ca`), and we ran it once.

### Execution

**Does it really run on-chain, through Reactive?**
Yes. 60 timed loops and 31 loops with a bot, each with links on three explorers. `node bench/report-hold.ts` looks them all up
again and needs no key: 429 checks, 0 differences. Reactive's proxy sends the callbacks, not our wallet.

**What latency did you measure, and how?**
Median 2.1 s, 95th percentile 3.0 s, slowest 3.9 s, 60 of 60 delivered. One clock: from the moment our computer first sees the
Base swap until Unichain's pending block shows the new price in our hook. From then on, a new swap pays the new fee. By block
times, which other projects use, it is 1.8 s and 2.6 s.

**Why is your number slower than some others?**
Because of how we measure. Unichain's blocks appear more than a second after the time they carry. Block times hide that wait.

**Did anything fail?**
Two early bot loops failed because of a bug in our script, before any price move. A first latency run stopped after 6 loops
because our wallet ran out of test ETH. Both are in the results folder.

### Integration

**Is the reactive contract doing real work, or is it a relay?**
It decides. It keeps both prices and sends only when the gap is 0.30% or more, when the price it sent has moved, or when it
doesn't know our pool's price yet. It also handles a bot's trade that arrives before the Base move. The hook can't do this,
because it can't see Base.

**How does the hook know a callback is genuine?**
`msg.sender` must be Reactive's callback proxy, and the first argument, which the proxy overwrites, must be our reactive
contract. That address is set once and can't be changed. Older prices are ignored.

**What if Reactive stops?**
No price arrives, so every hold is refunded in full. The pool is then an ordinary 0.30% pool. Anyone can call `settle`.

### Usefulness

**Who is this for?**
People who put money in a pool whose price is set somewhere else first, and don't watch it.

**Is it worth the cost today?**
By our estimate, yes for the busy pool we studied. A week of warnings would cost about $24 and get back $143 of the $189 lost.
A pool with about a sixth of its liquidity only breaks even. If every price were five times higher, the break-even would be 84% of
the pool we studied. Traders also pay about $25 a week in extra gas. Gas comes from our testnet loops and prices from the mainnets,
and we have not run it on mainnet ([the calculation](../results/late-settlement/README.md#what-the-warnings-cost)).

**What about a big price move?**
The hold is 0.10%, so a bot that beats the warning on a 2% move keeps most of its profit. Between these two pools most moves are
small. That is why 0.10% recovers 69%.

**Do honest traders lose money?**
Rarely. Live it was 1 of 31, a trader who swapped 0.8 s before the move in the same direction. The hook allows 1 s for Unichain's
clock, so it couldn't tell them from a fast bot.

### Craft and security

**How is it tested?**
130 Foundry tests against a real v4 PoolManager, including random inputs and gas limits. We broke 69 safety guards one at a time: the tests caught 64 at first, and all 69 after we added 5 tests. The source is
verified on Sourcify (exact match).

**Can a bot get its own late fee back as an LP?**
Not in one transaction. LPs are paid only inside Reactive's callback, which a bot can't call. It could hold liquidity when the
callback lands, but then it takes the risk of an LP.

**What can go wrong?**
See [SECURITY.md](SECURITY.md). The main ones: swap spam can drain the reactive contract's REACT, and a thin lead pool can be
manipulated. Both end in the normal fee, or in a late fee of at most 0.10%.

**Gas?**
A swap used 214,078 gas (median) on our pool and 116,739 on the plain pool. The worst callback in our tests used 221,000 of its
500,000 limit.

**What would you do next?**
Several lead pools instead of one, a cheaper rule for when to warn, a hold that grows with the size of the recent moves, and an
audit.
