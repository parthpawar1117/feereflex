#!/usr/bin/env bash
# Publishes verified source code for every deployed contract on Sourcify (free, no API key;
# supports Base Sepolia 84532, Unichain Sepolia 1301 and Reactive Lasna 5318007).
# Judges clicking an address then see readable Solidity instead of bytecode.
#
#   ./script/verify-hold.sh       (after ./script/deploy-hold.sh)
set -euo pipefail
cd "$(dirname "$0")/.."
DIR="${DEPLOYMENTS_DIR:-deployments/hold}"
j() { node -p "require('./$DIR/$1')$2"; }

verify() { # verify <address> <chainId> <contract path:name>
  echo "==> $3 on chain $2 at $1"
  forge verify-contract "$1" "$3" --chain "$2" --verifier sourcify --watch || echo "   (failed: see message above; safe to re-run)"
}

verify "$(j guarded.json .hook)"     1301    src/FeeReflexHoldHook.sol:FeeReflexHoldHook
verify "$(j reactive.json .reactive)" 5318007 src/FeeReflexHoldReactive.sol:FeeReflexHoldReactive
MOCK=lib/v4-core/lib/solmate/src/test/utils/mocks/MockERC20.sol:MockERC20
verify "$(j lead.json .tETH)"    84532 "$MOCK"
verify "$(j lead.json .tUSD)"    84532 "$MOCK"
verify "$(j guarded.json .tETH)" 1301  "$MOCK"
verify "$(j guarded.json .tUSD)" 1301  "$MOCK"

echo
echo "Check: https://repo.sourcify.dev/ (search an address) or the explorers' contract tabs."
