# Lesson 6: Deploying across three chains

## The order matters (and why)

| Step | Chain | Script | Needs from earlier steps |
|---|---|---|---|
| 1 | Base Sepolia | `DeployLead.s.sol` | nothing |
| 2 | Unichain Sepolia | `DeployGuarded.s.sol` | nothing (but the hook must exist before step 3) |
| 3 | Lasna | `DeployReactive.s.sol` | lead pool id (1), hook + guarded pool id (2) |
| 4 | Unichain Sepolia | `Wire.s.sol` | reactive address (3) |

The reactive contract subscribes to the hook's events in its constructor, so the hook must exist
first. The hook only trusts one reactive contract, so it learns that address last. Each script
writes `deployments/<step>.json`, and later scripts read those files: no copy-pasting addresses.

`./script/deploy-all.sh` runs all four, then `bench/status.ts`.

## Mining the hook address

v4 reads hook permissions from the address bits (lesson 2). `script/lib/HookMiner.sol` hashes
candidate salts until the CREATE2 address ends in exactly `0x2080` in its low 14 bits
(`beforeInitialize` = bit 13 = 0x2000, `beforeSwap` = bit 7 = 0x80). That takes ~16k tries on
average and costs no gas: it's computed locally before broadcasting.

The CREATE2 address depends on the **deployer**, the **salt** and the **hash of the init code**
(creation code + constructor arguments). Change any constructor argument and the salt must be
re-mined. The script does this every time.

## Two bugs the fork rehearsal caught before they cost real funds

We rehearsed the full deployment on **local forks** of the three real chains (anvil copies live
state, so the scripts talk to the actual Uniswap v4 contracts, the actual CREATE2 factory and the
actual Lasna system contract). It found two problems that unit tests couldn't:

1. **The owner would have been the factory.** The hook used `owner = msg.sender`. Deployed through
   the CREATE2 factory, `msg.sender` is the factory, so nobody could ever call `setReactive`. Fix:
   pass the owner as a constructor argument.
2. **Foundry's `new X{salt: s}` didn't route through the factory the miner assumed**, so the hook
   landed at a different address and v4 rejected it (`HookAddressNotValid`). Fix: call the
   factory explicitly with `salt ++ initCode`, independent of tool behaviour.

Lesson: unit tests prove logic; a rehearsal against real deployed contracts proves *deployment*.

## Rehearse it yourself (free, no wallet needed)

```bash
anvil --fork-url https://sepolia.base.org     --port 8545 &
anvil --fork-url https://sepolia.unichain.org --port 8546 &
anvil --fork-url https://lasna-rpc.rnk.dev/   --port 8547 &
K=$(cast wallet new --json | python -c "import sys,json;d=json.load(sys.stdin)['data'];d=d[0] if isinstance(d,list) else d;print(d['private_key'])")
A=$(cast wallet address $K)
for p in 8545 8546 8547; do cast rpc anvil_setBalance $A 0x56BC75E2D63100000 --rpc-url http://127.0.0.1:$p; done
PRIVATE_KEY=$K BASE_SEPOLIA_RPC=http://127.0.0.1:8545 UNICHAIN_SEPOLIA_RPC=http://127.0.0.1:8546 \
  LASNA_RPC=http://127.0.0.1:8547 DEPLOYMENTS_DIR=deployments/local-fork FOUNDRY_BROADCAST=broadcast-local \
  ./script/deploy-all.sh
```

The fork key is throwaway and the ETH is fake (`anvil_setBalance`); nothing touches a real chain.
`FOUNDRY_BROADCAST=broadcast-local` matters: forks keep the real chain ids, so without it Foundry
would file the fake fork transactions under `broadcast/<script>/84532/`, exactly where the real
deployment records go.

Then rehearse the benchmark against a local stand-in for Reactive (`bench/relay-sim.ts`, local forks
only) to check the whole pipeline, accounting included:

```bash
cd bench
node relay-sim.ts --deployments deployments/local-fork --base-rpc http://127.0.0.1:8545 \
  --uni-rpc http://127.0.0.1:8546 --lasna-rpc http://127.0.0.1:8547 &
PRIVATE_KEY=$K node run.ts --deployments deployments/local-fork --base-rpc http://127.0.0.1:8545 \
  --uni-rpc http://127.0.0.1:8546 --lasna-rpc http://127.0.0.1:8547 --label rehearsal --repeat 1
node summary.ts
```

## Funding: who pays for what

| Contract | Pays for | Funded with |
|---|---|---|
| Reactive contract (Lasna) | every `react()` + callback requests | 1 lREACT at deploy (`REACTIVE_FUNDING_WEI`) |
| Hook (Unichain) | each callback's execution, billed by the callback proxy | 0.01 ETH at deploy (`HOOK_FUNDING_WEI`) |
| Your wallet | deployments, benchmark swaps | faucets (see docs/YOUR-TASKS.md) |

## Check yourself

1. Why must step 2 happen before step 3?
2. You change `maxFee` in the hook config. Can you reuse the old salt?
3. Why does the reactive deploy script compare `token0Symbol` from both JSON files?

<details><summary>Answers</summary>

1. The reactive contract's constructor subscribes to the hook's `ReferenceSet` events and needs
   the guarded pool id, both created in step 2.
2. No. Constructor args are part of the init code hash, so the address changes; re-mine.
3. Each chain deployed its own tokens, and v4 sorts tokens by address, so tETH may be token0 on
   one chain and token1 on the other. Then the lead price must be inverted (`leadInverted`).
   Both cases were exercised in the rehearsals.
</details>
