# Lesson 5: Testing like a pro

Run everything with:

```bash
forge test -vv --no-dynamic-test-linking
```

`-vv` shows `console2.log` output. `--no-dynamic-test-linking` skips a Foundry speed-up that fails
on v4's large contracts.

## The three test files

| File | Compiler | Tests |
|---|---|---|
| `test/FeeMath.t.sol` | 0.8.26 | Pure math: unit tests + fuzzing |
| `test/FeeReflexHook.t.sol` | 0.8.26 | Hook against a **real** v4 PoolManager |
| `test/FeeReflexReactive.t.sol` | 0.8.29+ | Reactive contract against a mock system contract |

Why two compilers? Uniswap pins PoolManager to exactly 0.8.26; reactive-lib-omni needs 0.8.29 or
newer. One file can't import both, so each side is tested in its own file and Foundry picks the
compiler per file (`auto_detect_solc` in `foundry.toml`).

## Technique 1: real dependencies over mocks (hook tests)

`Deployers` from v4-core deploys a real PoolManager, test routers and tokens. Our hook runs inside
the actual v4 swap flow, so if we got the override flag or a selector wrong, the test fails like
production would. `test_feeIsAppliedInRealSwap` checks the fee in the PoolManager's own `Swap` event.

## Technique 2: put code at a special address

`deployCodeTo("FeeReflexHook.sol:FeeReflexHook", args, flaggedAddress)` runs our constructor at an
address whose low bits are the hook permissions. On a live chain we'll mine a CREATE2 salt instead.

## Technique 3: mocks where reality isn't available (reactive tests)

Lasna's system contract doesn't exist locally. `vm.etch(0x8888…, mockCode)` puts our `MockSystem`
at that exact address, and it records `subscribe` and `requestCallbackV_1_0` calls. Then:

- `vm.prank(SYSTEM)` makes the next call come from the system contract, as `react()` requires.
- We hand-build `LogRecord`s that look like real Swap events and check what callbacks result.

## Technique 4: fuzzing

A function named `testFuzz_...` with parameters gets called 512 times with random inputs (set in
`foundry.toml`). `bound(x, lo, hi)` squeezes a random value into a sensible range. Fuzzing found
nothing yet, but `testFuzz_arbStillClosesGapDownToBaseBand` *proves* the key economic property for
every gap and capture setting, not just the one we thought of.

## Technique 5: an economic test, not just a unit test

`test_LPsKeepMoreOfTheGap` is the most important test, because it tests the *claim*, not the code:

1. Two identical pools: one guarded by our hook, one plain 0.30% pool.
2. Same 2% price shock.
3. A rational arbitrageur trades each pool until it's no longer profitable. The price limit is
   `sqrtRef / sqrt(1 + fee)`, the point where the next unit costs more in fee than it earns.
4. Count every round, including after the reference expires.
5. Value the arbitrageur's profit at the true price, which equals the LPs' loss.

Result: arbitrageurs extract **76% less**, and both pools end at the same price.

## Check yourself

1. Why is a mock fine for the system contract but not for the PoolManager?
2. What does `vm.prank` do?
3. Why does the arbitrageur stop at `sqrtRef / sqrt(1 + fee)` instead of at `sqrtRef`?

<details><summary>Answers</summary>

1. Our hook's correctness depends on the PoolManager's exact behaviour (fee flags, swap math). For
   the system contract we only need its interface: "it calls react, it records callbacks".
2. Makes the next call's `msg.sender` a given address.
3. Past that point, the fee paid on the next unit is larger than the price gap it captures.
</details>
