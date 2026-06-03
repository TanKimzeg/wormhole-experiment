import { execFileSync } from "node:child_process";
import path from "node:path";
import { ethers } from "ethers";
import { repoRoot } from "./local-config.js";
import { readEvmAddressesFromForgeBroadcast } from "./evm-addresses.js";

export async function deployTestTokenIfMissing(
  evmRpcUrl: string,
  initEvmChainId: number
): Promise<void> {
  const root = repoRoot();
  const ethDir = path.join(root, "wormhole", "ethereum");
  const broadcastPath = path.join(
    ethDir,
    "broadcast",
    "DeployTestToken.s.sol",
    String(initEvmChainId),
    "run-latest.json"
  );

  const provider = new ethers.providers.JsonRpcProvider(evmRpcUrl);

  // If broadcast exists, still verify the address has bytecode (Ganache may have been reset).
  const { existsSync } = await import("node:fs");
  if (existsSync(broadcastPath)) {
    try {
      const evm = readEvmAddressesFromForgeBroadcast(initEvmChainId);
      if (evm.testErc20) {
        const code = await provider.getCode(evm.testErc20);
        if (code && code !== "0x") {
          return;
        }
      }
    } catch {
      // If parsing fails, fall through to re-deploy.
    }
  }

  const accounts = (await provider.listAccounts()) as string[];
  if (!accounts.length) {
    throw new Error(`无法从 ${evmRpcUrl} 读取 unlocked account，无法部署测试币。`);
  }

  const sender = accounts[0];

  // Run from wormhole/ethereum, so that it can pick up foundry config and deps.
  // Use --unlocked so we don't need private keys.
  execFileSync(
    "forge",
    [
      "script",
      "./forge-scripts/DeployTestToken.s.sol:DeployTestToken",
      "--rpc-url",
      evmRpcUrl,
      "--sender",
      sender,
      "--unlocked",
      "--broadcast",
    ],
    { cwd: ethDir, stdio: "inherit" }
  );
}
