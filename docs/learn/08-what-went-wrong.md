# Lesson 8: What went wrong, and how each problem was caught

Every bug below was real. None reached a published number, because each was caught by a deliberate
check rather than by luck. This is the part of the project worth telling in an interview.

| # | Bug | Where | Caught by | Lesson |
|---|---|---|---|---|
| 1 | Fee formula `c × gap` left pools 0.75% mispriced; first test said 88% savings | contract design | deriving the arbitrageur's stopping condition by hand | test the *claim*, not just the code |
| 2 | Hook owner would have been the CREATE2 factory | deployment | fork rehearsal against the real factory | unit tests can't see how you deploy |
| 3 | Foundry's `new X{salt}` didn't use the factory the miner assumed | deployment | fork rehearsal (`HookAddressNotValid`) | call infrastructure explicitly |
| 4 | First price move after deployment ignored (own pool's price unknown) | reactive contract | fork rehearsal with a Reactive stand-in | test the first event, not just steady state |
| 5 | viem's receipt waiter hangs on auto-mining forks | benchmark | rehearsal timeout | know what your library waits for |
| 6 | Foundry's default 1 gwei tip cost 0.00066 ETH on a 0.000000016 gwei chain | funding | reconciling the balance after the tx | read the effective gas price, not the quote |
| 7 | Stale reads from load-balanced public RPCs made clean-up revert and stop; savings inflated to 90–96% | benchmark v1 | asking why live beat the model, then counting reverted txs | **when results look better than the model, suspect the measurement** |
| 8 | "Savings" above 100% when arbitrageurs lost money | reporting | reading the raw per-loop data | define the metric conservatively before publishing it |
| 9 | Planned stop landed 11 s into a loop instead of between loops | benchmark ops | comparing the chain's tx list with the record | the chain is the source of truth, not your log |

## The pattern

1. **Rehearse against real deployed contracts** (forks) before spending anything.
2. **Every surprising number gets an explanation before it gets published.** Bug 7 was found
   because 90% was *better* than the 76% the model predicted, and "better than expected" is a
   reason to check, not to celebrate.
3. **Keep the evidence when you're wrong.** The superseded benchmark is still in `results/superseded/`
   with an explanation. Judges trust a project more when it shows its corrections.
4. **Verify independently.** `bench/audit-savings.ts` rebuilds the savings from raw chain events
   without using the benchmark's own numbers; it matched to the wei in 14/14 loops.

## Check yourself

1. Why couldn't unit tests catch bugs 2 and 3?
2. In bug 7, why did *unconverged* pools make savings look *better*?
3. Why is "arbitrageur lost money" counted as 0 extraction instead of a gain?

<details><summary>Answers</summary>

1. Unit tests deploy with `deployCodeTo` / `new` from the test contract; the bugs were about who
   `msg.sender` is and which deployer CREATE2 uses on a real chain.
2. The leftover mispricing pointed the opposite way to the next shock, so the next loop's gap on the
   guarded pool started smaller than on the control pool, leaving less for the arbitrageur to take.
3. It happened because the arbitrageur sized its trade for the old fee; a smarter arbitrageur
   wouldn't repeat it. Counting the loss as an LP gain would credit FeeReflex with a mistake it
   didn't cause.
</details>
