#!/usr/bin/env bash
# Run Guardiand

set -euo pipefail

# main for now (until we make a release)
DOCKER_IMAGE="ghcr.io/wormhole-foundation/guardiand:v2.23.11"

DOCKER_FLAGS="-p 7070:7070 -p 7071:7071 -p 6060:6060 -p 8999:8999/udp --add-host=host.docker.internal:host-gateway --platform linux/amd64"
HOST="host.docker.internal"
TERRAD_HOST="host.docker.internal"

# Resolve local EVM Core Bridge address from Foundry broadcast output.
# This avoids hardcoding a contract address that may not match the latest `yarn evm` deployment.
INIT_EVM_CHAIN_ID="${INIT_EVM_CHAIN_ID:-1337}"
CORE_BROADCAST_FILE="wormhole/ethereum/broadcast/DeployCore.s.sol/${INIT_EVM_CHAIN_ID}/run-latest.json"

ETH_CONTRACT="${EVM_CORE_BRIDGE:-}"
if [ -z "${ETH_CONTRACT}" ] && [ -f "${CORE_BROADCAST_FILE}" ]; then
    ETH_CONTRACT=$(jq -r '.returns.deployedAddress.value // empty' "${CORE_BROADCAST_FILE}")
fi

# Fallback to previous default (may be stale if deployments changed).
ETH_CONTRACT="${ETH_CONTRACT:-0xC89Ce4735882C9F0f0FE26686c53074E09B0D550}"


# NOTE: guardiand:v2.23.11 in --unsafeDevMode expects many chain RPC flags.
# For our local validator, we only need:
# - EVM (eth) watcher pointing at local Ganache
# - Solana watcher pointing at local solana-test-validator
# Everything else is explicitly disabled via "--*RPC none".
docker run --rm --name guardiand $DOCKER_FLAGS --hostname guardian-0 --cap-add=IPC_LOCK "$DOCKER_IMAGE" node \
    --unsafeDevMode \
    --guardianKey /bridge.key \
    --publicRPC "0.0.0.0:7070" \
    --publicWeb "0.0.0.0:7071" \
    --publicGRPCSocket /publicGRPC.sock \
    --adminSocket /admin.sock \
    --dataDir /data \
    --ethRPC "ws://${HOST}:8545" \
    --ethContract "${ETH_CONTRACT}" \
    --bscRPC none \
    --polygonRPC none \
    --avalancheRPC none \
    --klaytnRPC none \
    --celoRPC none \
    --moonbeamRPC none \
    --arbitrumRPC none \
    --optimismRPC none \
    --baseRPC none \
    --oasisRPC none \
    --auroraRPC none \
    --fantomRPC none \
    --karuraRPC none \
    --acalaRPC none \
    --neonRPC none \
    --sepoliaRPC none \
    --solanaContract Bridge1p5gheXUvJ6jGWGeCsgPKgnE3YgdGKRVCMY9o \
    --solanaRPC "http://${HOST}:8899"
