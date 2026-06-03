import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type LocalConfig = {
  evmRpcUrl: string;
  solanaRpcUrl: string;
  guardianRpcUrl: string;

  solanaCoreBridge: string;
  solanaTokenBridge: string;

  // Optional overrides
  evmCoreBridge?: string;
  evmTokenBridge?: string;

  // Solana keypair json path
  solanaKeypairPath: string;

  // EVM ERC20 address (optional override)
  erc20Address?: string;

  // Amount in human units (defaults to 1)
  amount?: string;
};

export const DEFAULT_CONFIG: LocalConfig = {
  evmRpcUrl: process.env.EVM_RPC_URL ?? "http://127.0.0.1:8545",
  solanaRpcUrl: process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899",
  guardianRpcUrl: process.env.GUARDIAN_RPC_URL ?? "http://127.0.0.1:7071",

  solanaCoreBridge:
    process.env.SOLANA_CORE_BRIDGE ??
    "Bridge1p5gheXUvJ6jGWGeCsgPKgnE3YgdGKRVCMY9o",
  solanaTokenBridge:
    process.env.SOLANA_TOKEN_BRIDGE ??
    "B6RHG3mfcckmrYN1UhmJzyS1XX3fZKbkeUcpJe9Sy3FE",

  evmCoreBridge: process.env.EVM_CORE_BRIDGE,
  evmTokenBridge: process.env.EVM_TOKEN_BRIDGE,

  solanaKeypairPath:
    process.env.SOLANA_KEYPAIR ??
    path.join(os.homedir(), ".config", "solana", "id.json"),

  erc20Address: process.env.ERC20_ADDRESS,
  amount: process.env.AMOUNT ?? "1",
};

export function readJson<T>(filePath: string): T {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw) as T;
}

export function exists(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export function repoRoot(): string {
  // This file is experiments/ts-sdk/src/local-config.ts
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..", "..");
}
