# Lesson 3: Reactive Network

## The problem it solves

Smart contracts can't act on their own. Something has to send a transaction. For "when X happens on
chain A, do Y on chain B", people normally run a **bot**: a server that watches A over RPC, holds a
private key, and sends transactions to B. Bots go down, lag, need paying, and their keys get stolen.

Reactive Network is a blockchain whose contracts **run automatically when events happen on other
chains**. No server, no hot key.

## The loop, with real names

```
origin chain (Base Sepolia)          Reactive Network (Lasna)             destination (Unichain Sepolia)
PoolManager emits Swap  ───────────▶ system contract calls               callback proxy calls
                                      FeeReflexReactive.react(log) ─────▶ FeeReflexHook.setReference(...)
```

1. **Subscribe.** In its constructor, our contract tells the system contract (`0x8888…8888`)
   which events it cares about: `(chainId, contract address, topic0, topic1, topic2, topic3)`.
   `REACTIVE_IGNORE` is a wildcard.
2. **React.** When a matching log appears, the system contract calls our `react(LogRecord)` in a
   Lasna transaction. `LogRecord` holds the chain id, emitting address, topics, data and block number.
3. **Callback.** Inside `react` we call `SYSTEM.requestCallbackV_1_0(chainId, recipient, gasLimit, payload)`.
   Reactive delivers it as a real transaction on the destination chain, sent by that chain's
   **callback proxy** contract.

## What changed with Omni

The hackathon is about **Reactive Omni**, the new version built on CometBFT: ~1 s blocks with instant
finality instead of ~7 s. Code differences we rely on (from `reactive-lib-omni`):

- `react()` is called by the system contract and guarded by `onlySystem`.
- Subscriptions are made directly in the constructor.
- Callbacks are requested with `SYSTEM.requestCallbackV_1_0(...)` (the old `emit Callback(...)` is
  deprecated).

## Authentication: how the hook knows it's really us

Anyone can call `setReference` on the hook, so it checks two things:

1. `msg.sender == callbackProxy`: the call came through Reactive's proxy on Unichain.
2. The **first argument** equals our reactive contract's address. The proxy *overwrites* the first
   `address` argument of every payload with the address of the reactive contract that requested
   it. Whatever we put there (we use `address(0)`) is replaced, so it can't be faked.

Both checks are needed. Without (2), any reactive contract could set our price.

## Paying for it

- The **reactive contract** pays Lasna gas (in lREACT on testnet) for each `react` and callback
  request. We fund it at deploy (`payable` constructor).
- The **destination contract** (our hook) is billed by the callback proxy for the callback's gas.
  The proxy collects through `pay()`. Unpaid debt blocks further callbacks, so the hook holds a
  little testnet ETH and exposes `coverDebt()`.

## Chicken and egg

The reactive contract needs the hook's address (to subscribe and send callbacks), and the hook needs
the reactive contract's address (to authenticate). So: deploy hook, deploy reactive contract with
the hook's address, then call `hook.setReactive(rc)` once.

## Where in our code

- `FeeReflexReactive.constructor`: three `SYSTEM.subscribe(...)` calls.
- `FeeReflexReactive.react`: decodes the Swap data, updates prices, calls `_maybePush`.
- `FeeReflexReactive._maybePush`: builds the payload with `address(0)` first and requests the callback.
- `FeeReflexHook.setReference`: the two authentication checks plus out-of-order protection.

## Check yourself

1. Why is `msg.sender == callbackProxy` not enough on its own?
2. What would break if the hook stopped holding ETH?
3. Two callbacks arrive in the wrong order. What does the hook do, and why?

<details><summary>Answers</summary>

1. The proxy delivers callbacks for *every* reactive contract. The injected first argument tells
   us *which* one sent it.
2. Callback debt would build up and Reactive would stop delivering our callbacks.
3. It compares `originBlock`. An older observation is ignored (event `ReferenceIgnored`), so a late
   callback never overwrites newer information.
</details>
