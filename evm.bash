#!/usr/bin/env bash

set -euo pipefail

# Start EVM Chain 0
npx pm2 delete evm 2> /dev/null || true
npx pm2 start 'npx ganache --accounts 11 --chain.chainId 1337 --server.host 0.0.0.0 -p 8545 -m "myth like bonus scare over problem client lizard pioneer submit female collect" --block-time 1' --name evm

# Start EVM Chain 1
# npx pm2 delete evm1 2> /dev/null || true
# npx pm2 start 'npx ganache --accounts 11 --chain.chainId 1397 -p 8546 -m "myth like bonus scare over problem client lizard pioneer submit female collect" --block-time 1' --name evm1

cd wormhole/ethereum

# Install Wormhole Eth Dependencies
make .env build

set -a
. .env
set +a

RPC_URL="http://127.0.0.1:8545"
SENDER=$(curl -s -X POST -H "Content-Type: application/json" \
	--data '{"jsonrpc":"2.0","method":"eth_accounts","params":[],"id":1}' \
	"$RPC_URL" | jq -r '.result[0]')

if [[ -z "${SENDER:-}" || "${SENDER}" == "null" ]]; then
	echo "Unable to read an unlocked account from ganache"
	exit 1
fi

# Deploy Wormhole Contracts to EVM Chain 0 (forge scripts)
RPC_URL="$RPC_URL" SENDER="$SENDER" ./sh/deployCoreBridge.sh

core_run_file="broadcast/DeployCore.s.sol/${INIT_EVM_CHAIN_ID}/run-latest.json"
WORMHOLE_ADDRESS=$(jq -r '.returns.deployedAddress.value' "$core_run_file")

RPC_URL="$RPC_URL" SENDER="$SENDER" WORMHOLE_ADDRESS="$WORMHOLE_ADDRESS" ./sh/deployTokenBridge.sh
# Deploy Test Tokens to EVMChain 0
# npx truffle exec scripts/deploy_test_token.js
# # Register EVM Chain 0 on Wormhole
# npx truffle exec scripts/register_all_chains.js

# Deploy Wormhole Contracts to EVM Chain 1
# perl -pi -e 's/CHAIN_ID=0x2/CHAIN_ID=0x4/g;s/EVM_CHAIN_ID=1/EVM_CHAIN_ID=1397/g' .env && perl -pi -e 's/8545/8546/g' truffle-config.js 
# npm run migrate && npx truffle exec scripts/deploy_test_token.js && npx truffle exec scripts/register_all_chains.js
# perl -pi -e 's/CHAIN_ID=0x4/CHAIN_ID=0x2/g;s/EVM_CHAIN_ID=1397/EVM_CHAIN_ID=1/g' .env && perl -pi -e 's/8546/8545/g' truffle-config.js
