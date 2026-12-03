# Tasks that need you

**What is left (4 December 2026).** The second version is deployed, verified and tested live. Sections 1 to 4 below are the history
of the first version.

- [ ] Record the demo video (under 3 minutes) with [DEMO-SCRIPT.md](DEMO-SCRIPT.md).
- [ ] Paste the video link into `README.md` and `docs/SUBMISSION.md`.
- [ ] Submit on DoraHacks with [SUBMISSION.md](SUBMISSION.md) and **Every Second Counts** as the track. The deadline is Sunday
      6 December 2026, 01:30 IST.

# History

Everything else in the repo is built and rehearsed on forks of the real chains. These steps need
your wallet, your funds or your decision, so they're yours. Do them in order; each one says how to
check it worked.

> **Safety rule:** use a brand-new wallet that only ever holds testnet funds. Never paste a private
> key into chat, a website, a commit or an issue. `.env` is git-ignored; keep it that way.

**Status (2026-11-15):** wallet created → `0xd2c49fa68E900d6A289C71A318Db0C0F4990deeB` (key in `.env`).
Configuration, RPCs, chain ids and every external address verified against live chains; all
deploy scripts dry-run successfully against live state.

**Funding log (2026-11-15):**
- Google Cloud faucet → 0.05 Sepolia ETH (tx `0x4cc3098311a4…`)
- Sepolia → Reactive faucet 0.03 ETH → 3.15 lREACT on Lasna (tx `0x6da9557c6e68…`)
- Sepolia → Unichain bridge 0.019 ETH → arrived on Unichain Sepolia in ~90 s (tx `0x8bb260518b25…`)
- Sepolia → Base Sepolia portal 0.00033 ETH (tx `0xc4ea35367f9a…`); Base needs only ~0.00004 ETH of gas
- Lesson: Foundry's default 1 gwei priority fee cost 0.00066 ETH on Sepolia, where the base fee was
  0.000000016 gwei. Pass `--priority-gas-price` explicitly on near-zero-fee testnets.
- Step 2 of the deployment is live: hook `0x5323057F37Af59216D7de5CA7c3e965c57f8A080` (Unichain Sepolia).

## 1. Create a throwaway testnet wallet (2 min) — DONE

```bash
export PATH="$HOME/.foundry/bin:$PATH"
cast wallet new
```

It prints an address and a private key. Copy the private key into a new `.env` file (template:
`.env.example`):

```
PRIVATE_KEY=0x...your new key...
```

**Check:** `node bench/status.ts` prints your address under `== wallet`.

## 2. Get testnet funds: the free route (2 faucet claims by you, the rest by Claude)

Researched 2026-11-15 from official docs and the live faucet pages. Wallet: `0xd2c49fa68E900d6A289C71A318Db0C0F4990deeB`

### What we actually need (measured gas prices, not guesses)

| Chain | Gas price (live) | Need | Why |
|---|---|---|---|
| Base Sepolia | 0.006 gwei | **0.005 ETH** | deploy + 24 shock swaps ≈ 8M gas ≈ 0.00005 ETH; the rest is margin |
| Unichain Sepolia | 0.0015 gwei | **≈ 0.015 ETH** | 0.01 ETH funds the hook for callback bills (deploy config) + ≈ 0.0001 gas |
| Lasna | **100 gwei** | **3 lREACT** (top up if needed) | the real cost: deploy ≈ 0.15, contract funding 1.0, every `react()` ≈ 0.004–0.03 (estimate until measured live) |
| Ethereum Sepolia | ≈ 0 gwei | 0.05 ETH (transit) | source for lREACT and for bridging to Unichain |

### The route

| Step | Who | What | Verified |
|---|---|---|---|
| A | **you** | [Google Cloud Sepolia faucet](https://cloud.google.com/application/web3/faucet/ethereum/sepolia): paste the wallet address, click **Get 0.05 Sepolia ETH**. Google sign-in. It *may* ask for a 0.001 mainnet-ETH balance (risk-based check, per its FAQ); if it does, use step A′. | live page read |
| A′ | **you**, only if A is refused | [Superchain Faucet](https://console.optimism.io/faucet): sign in, pick **Sepolia**, 0.01 ETH/24 h (20× more with Coinbase Verification, World ID, Gitcoin Passport or an attestation). Repeat daily. | live page read |
| B | **you** | [Superchain Faucet](https://console.optimism.io/faucet): sign in, pick **Base Sepolia**, claim 0.01 ETH. | live page read |
| C | Claude, after your OK | Ethereum Sepolia: send 0.03 ETH to Reactive's faucet contract `0x9b9BB25f1A81078C544C829c5EB7822d747Cf434` → 3 lREACT on Lasna (1 ETH = 100 lREACT, never > 5 ETH per tx). | Reactive docs + code on-chain |
| D | Claude, after your OK | Ethereum Sepolia: `depositETH` 0.019 ETH into the official Unichain Sepolia bridge `L1StandardBridgeProxy 0xeA58fcA6849d79EAd1f26608855c2D6407d54Ce2` → same address on Unichain Sepolia in a few minutes. | Unichain docs + bridge/messenger/portal/system-config cross-checked on-chain |

No MetaMask, no real ETH, no unknown contracts. Rejected: Alchemy and QuickNode (both require a
mainnet ETH balance, QuickNode per its own FAQ); thirdweb (works, 0.01 ETH/day, but needs a wallet
connected, so it would mean importing the key into MetaMask).

**Optional, saves 0.008 ETH on Unichain:** callbacks bill a few hundred thousand gas at 0.0015 gwei,
so 0.01 ETH of hook funding is ~1000× more than a benchmark needs. Setting
`HOOK_FUNDING_WEI=2000000000000000` (0.002 ETH) in `.env` would need no code change. Left at the
default unless you choose otherwise.

**Check:** `node bench/status.ts` shows `ok` for all three balances.

## 3. Deploy (≈3 min, one command)

```bash
./script/deploy-all.sh
./script/verify.sh        # publishes verified source on Sourcify for all contracts
```

It deploys in order (Base → Unichain → Lasna → wire) and ends with the health check. Addresses are
written to `deployments/*.json`.

**Check:** the script ends with `all checks passed.`

## 4. Run the live benchmark (≈10–15 min)

```bash
cd bench
node run.ts --delays 0,1000,2000,3000,5000,8000 --repeat 4 --shock-bps 200
node summary.ts
```

**Check:** the summary shows every loop delivered (if many loops show `NO CALLBACK`, see
Troubleshooting in docs/learn/07-benchmark.md). Then run `node verify-results.ts` and
`node audit-savings.ts` on the same file. Done for this deployment: final record
`results/SUMMARY-live-corrected-final.md`.

Steps 2–4 are DONE (2026-11-15): deployed on all three testnets, verified on Sourcify, 14-loop
corrected live benchmark complete and audited (docs/RESULTS.md). No further funding is available;
the reactive contract keeps ~0.27 lREACT, enough for one optional on-camera loop.

## 5. Decisions for the first version

- [x] Publish the demo site: https://feereflex.vercel.app (Vercel).
- [x] Merge `feat/real-market-replay` into `main`.
- [x] Answer form Q4 in docs/SUBMISSION.md (first time with Reactive / first smart contract?).
