#!/usr/bin/env bash
# Deploys the second version of FeeReflex (the one that holds back 0.10% of each swap) across all three chains, in order, then runs the read-only health check.
#
#   1. Base Sepolia      lead pool (tokens + plain v4 pool + liquidity)
#   2. Unichain Sepolia  hook (mined CREATE2 address) + guarded pool + control pool
#   3. Reactive Lasna    reactive contract (reads addresses from steps 1-2)
#   4. Unichain Sepolia  hook.setReactive(reactive)
#
# Usage:   ./script/deploy-hold.sh          (reads PRIVATE_KEY and RPC URLs from .env)
# DRY_RUN=1 simulates step 1 and 2 against the live chains and sends nothing.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -f .env ]; then
  # export everything defined in .env without echoing it
  set -a; . ./.env; set +a
fi
: "${PRIVATE_KEY:?PRIVATE_KEY missing: copy .env.example to .env and fill it in}"
BASE_RPC="${BASE_SEPOLIA_RPC:-https://sepolia.base.org}"
UNI_RPC="${UNICHAIN_SEPOLIA_RPC:-https://sepolia.unichain.org}"
LASNA_RPC_URL="${LASNA_RPC:-https://lasna-rpc.rnk.dev/}"
BROADCAST=--broadcast
if [ "${DRY_RUN:-0}" = "1" ]; then BROADCAST=""; DEPLOYMENTS_DIR=deployments/local-dry-run; FORCE=1; fi
export DEPLOYMENTS_DIR="${DEPLOYMENTS_DIR:-deployments/hold}"
mkdir -p "$DEPLOYMENTS_DIR"

if [ -f "$DEPLOYMENTS_DIR/guarded.json" ] && [ "${FORCE:-0}" != "1" ]; then
  echo "A deployment already exists in $DEPLOYMENTS_DIR/. Re-run with FORCE=1 to deploy a fresh set."
  exit 1
fi

run() { # run <label> <script> <rpc>
  echo; echo "==> $1"
  forge script "$2" --rpc-url "$3" $BROADCAST --slow ${FORGE_EXTRA_ARGS:-}
}

run "1/4 lead pool on Base Sepolia"            script/DeployLead.s.sol     "$BASE_RPC"
run "2/4 hook + pools on Unichain Sepolia"     script/DeployHoldGuarded.s.sol  "$UNI_RPC"
if [ "${DRY_RUN:-0}" = "1" ]; then echo "Dry run finished. Nothing was sent."; exit 0; fi
run "3/4 reactive contract on Lasna"           script/DeployHoldReactive.s.sol "$LASNA_RPC_URL"
run "4/4 wire hook -> reactive on Unichain"    script/Wire.s.sol           "$UNI_RPC"

echo; echo "==> health check"
node bench/status-hold.ts --deployments "$DEPLOYMENTS_DIR" --base-rpc "$BASE_RPC" --uni-rpc "$UNI_RPC" --lasna-rpc "$LASNA_RPC_URL"
