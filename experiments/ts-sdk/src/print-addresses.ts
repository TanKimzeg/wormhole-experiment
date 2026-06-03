import { ethers } from "ethers";
import { DEFAULT_CONFIG } from "./local-config.js";
import { readEvmAddressesFromForgeBroadcast } from "./evm-addresses.js";

const INIT_EVM_CHAIN_ID = Number(process.env.INIT_EVM_CHAIN_ID ?? 1337);

async function main() {
  const evm = readEvmAddressesFromForgeBroadcast(INIT_EVM_CHAIN_ID);
  const provider = new ethers.providers.JsonRpcProvider(DEFAULT_CONFIG.evmRpcUrl);
  const accounts = await provider.listAccounts();

  console.log("EVM RPC:", DEFAULT_CONFIG.evmRpcUrl);
  console.log("EVM core:", evm.coreBridge);
  console.log("EVM tokenBridge:", evm.tokenBridge);
  console.log("EVM testERC20:", evm.testErc20 ?? "(not deployed yet)");
  console.log("EVM signer (unlocked):", accounts[0] ?? "(none)");

  console.log("Solana RPC:", DEFAULT_CONFIG.solanaRpcUrl);
  console.log("Solana core:", DEFAULT_CONFIG.solanaCoreBridge);
  console.log("Solana tokenBridge:", DEFAULT_CONFIG.solanaTokenBridge);

  console.log("Guardian RPC:", DEFAULT_CONFIG.guardianRpcUrl);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
