# Learning FeeReflex

These lessons explain every concept FeeReflex uses, in the order you need them. Each one ends with
**"Where in our code"** and **"Check yourself"** questions. If you can answer those, you understand
the project well enough to explain it in an interview or a demo video.

The lessons explain the first version, and the current one is built on it. Read [the new part](../ARCHITECTURE.md#the-current-version-charging-a-swap-after-it-happened)
after lesson 4: it adds the 0.10% that stays in the pool for 6 seconds.

| # | Lesson | You'll understand |
|---|---|---|
| 1 | [The problem: LVR](01-lvr.md) | Why passive LPs lose money to arbitrageurs, and what we're trying to fix |
| 2 | [Uniswap v4 and hooks](02-uniswap-v4-hooks.md) | PoolManager, PoolKey, sqrtPriceX96, hook address bits, dynamic fees |
| 3 | [Reactive Network](03-reactive-network.md) | Subscriptions, `react()`, callbacks, the proxy, paying for gas |
| 4 | [FeeReflex design decisions](04-design-decisions.md) | Why every rule in our contracts is the way it is |
| 5 | [Testing like a pro](05-testing.md) | Foundry, fuzzing, mocks, and the economic A/B test |
| 6 | [Deploying across three chains](06-deploy.md) | Deployment order, mining a hook address, fork rehearsals, funding |
| 7 | [Benchmarking honestly](07-benchmark.md) | What the live benchmark measures, how, and its limits |
| 8 | [What went wrong](08-what-went-wrong.md) | Nine real bugs, how each was caught, and the pattern behind it |

Also read: [results](../RESULTS.md) · [architecture](../ARCHITECTURE.md) · [threat model](../SECURITY.md) · [judge Q&A](../JUDGE-QA.md) · [your tasks](../YOUR-TASKS.md) · [demo script](../DEMO-SCRIPT.md)

## Vocabulary cheat-sheet

| Term | Meaning |
|---|---|
| LP | Liquidity provider: someone who deposits two tokens into a pool and earns swap fees |
| Arbitrage | Buying where something is cheap and selling where it's expensive |
| LVR | Loss-versus-rebalancing: what LPs lose to arbitrageurs when their pool's price is stale |
| bps | Basis point, 0.01%. 100 bps = 1% |
| pips | Uniswap v4 fee unit, 0.0001%. 3000 pips = 0.30%, 1,000,000 = 100% |
| sqrtPriceX96 | How v4 stores price: `sqrt(token1/token0) × 2^96` |
| Hook | A contract attached to a v4 pool that runs custom code at set moments (before a swap, etc.) |
| Reactive contract | A contract on Reactive Network that runs automatically when events happen on other chains |
| Callback | A transaction Reactive Network sends to a destination chain on your contract's behalf |
| Origin / destination | Chain where the watched event happens / chain where the callback lands |
