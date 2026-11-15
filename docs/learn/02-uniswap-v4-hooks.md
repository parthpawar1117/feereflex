# Lesson 2: Uniswap v4 and hooks

## One contract for every pool: the PoolManager

In Uniswap v2/v3, every pool was its own contract. In v4 there is **one** contract per chain, the
`PoolManager`, which holds the state of every pool. A pool is identified by its **PoolKey**:

```solidity
struct PoolKey {
    Currency currency0;   // the token with the lower address
    Currency currency1;
    uint24 fee;           // fixed fee in pips, OR the DYNAMIC_FEE_FLAG (0x800000)
    int24 tickSpacing;
    IHooks hooks;         // our hook contract, or address(0) for none
}
```

`PoolId = keccak256(abi.encode(poolKey))`. Same tokens with a different hook = a different pool.

**Why it matters for us:** every v4 pool on a chain emits its `Swap` event from the *same*
PoolManager address. So when our reactive contract subscribes, it must filter on the pool id
(`topic1`), or it would receive every swap of every pool on Base.

## How v4 stores price: sqrtPriceX96

v4 stores `sqrtPriceX96 = sqrt(price) × 2^96`, where price = token1 per token0. Square roots make
the swap math cheaper; the `× 2^96` turns a fraction into a big integer (fixed point).

**Our trick (in `FeeMath.gapBps`):** to compare two pools we only need the ratio of their prices:

```
priceA / priceB = (sqrtA / sqrtB)^2
```

The `2^96` cancels out, so we never convert to a human price on-chain.

## Hooks: your code inside the pool

A hook is a contract the PoolManager calls at specific moments: before/after initialize, add or
remove liquidity, swap, donate. FeeReflex uses two:

| Hook | What we do |
|---|---|
| `beforeInitialize` | Refuse pools that don't use dynamic fees |
| `beforeSwap` | Compute this swap's fee and return it |

### The weird part: permissions live in the ADDRESS

The PoolManager doesn't ask your hook which functions it implements. It reads the **lowest 14 bits
of the hook's address**. Bit 13 set = "call beforeInitialize", bit 7 set = "call beforeSwap", and so
on (`Hooks.sol`). So FeeReflexHook must be deployed at an address ending in exactly the right bit
pattern.

How do you choose your contract's address? With `CREATE2`, an address depends on
`(deployer, salt, bytecode)`. We try salts until the address has the right bits ("mining"). With 2
required bits out of 14, that takes ~16k tries on average, which is instant on a laptop.

In tests we skip mining: Foundry's `deployCodeTo` places code at any address we like.

## Dynamic fees, two flavours

1. Pool created with `fee = DYNAMIC_FEE_FLAG`. Now its fee can change.
2. Two ways to change it:
   - `poolManager.updateDynamicLPFee(key, fee)` sets a stored fee for all future swaps.
   - **Return a fee from `beforeSwap` with `OVERRIDE_FEE_FLAG` (0x400000) set.** This applies to *this
     swap only*.

We use the per-swap override because our fee depends on the **direction** of each swap. Toxic swaps
pay more, ordinary swaps pay the base fee. A single stored fee couldn't do that.

## Where in our code

- `FeeReflexHook.beforeSwap` returns `fee | LPFeeLibrary.OVERRIDE_FEE_FLAG`.
- `FeeReflexHook.constructor` calls `Hooks.validateHookPermissions`, which reverts if deployed at an
  address with the wrong bits.
- `FeeReflexHook.beforeInitialize` checks `key.fee.isDynamicFee()`.
- `quoteFee` reads the live price with `StateLibrary.getSlot0`.

## Check yourself

1. Why must the reactive contract filter Swap events by `topic1`?
2. What happens if you deploy the hook at a random address?
3. Why not use `updateDynamicLPFee` from the callback instead of the beforeSwap override?
4. A swap has `zeroForOne = true`. Does the pool price go up or down?

<details><summary>Answers</summary>

1. The PoolManager emits Swap for every pool on the chain; topic1 is the PoolId.
2. `validateHookPermissions` reverts in the constructor. Even without it, the PoolManager would
   skip our hook functions or call ones we don't support.
3. A stored fee applies to both directions, so ordinary users would pay the high fee too.
4. Down: you sell token0 into the pool, so token0 gets cheaper in token1 terms.
</details>
