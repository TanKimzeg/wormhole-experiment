import path from "node:path";
import { exists, readJson, repoRoot } from "./local-config.js";

type ForgeRunLatest = {
  returns?: Record<string, { value: string }>;
};

export type EvmAddresses = {
  coreBridge: string;
  tokenBridge: string;
  testErc20?: string;
};

function fromForgeRun(filePath: string, key: string): string | undefined {
  const parsed = readJson<ForgeRunLatest>(filePath);
  return parsed.returns?.[key]?.value;
}

export function readEvmAddressesFromForgeBroadcast(
  initEvmChainId: number
): EvmAddresses {
  const root = repoRoot();
  const base = path.join(root, "wormhole", "ethereum", "broadcast");

  const coreRun = path.join(
    base,
    "DeployCore.s.sol",
    String(initEvmChainId),
    "run-latest.json"
  );
  const tokenRun = path.join(
    base,
    "DeployTokenBridge.s.sol",
    String(initEvmChainId),
    "run-latest.json"
  );
  const testTokenRun = path.join(
    base,
    "DeployTestToken.s.sol",
    String(initEvmChainId),
    "run-latest.json"
  );

  if (!exists(coreRun)) {
    throw new Error(
      `找不到 ${coreRun}。请先在仓库根目录运行 yarn evm（或 yarn start）完成 EVM 合约部署。`
    );
  }
  if (!exists(tokenRun)) {
    throw new Error(
      `找不到 ${tokenRun}。请先在仓库根目录运行 yarn evm（或 yarn start）完成 TokenBridge 部署。`
    );
  }

  const coreBridge = fromForgeRun(coreRun, "deployedAddress") ?? "";
  const tokenBridge = fromForgeRun(tokenRun, "deployedAddress") ?? "";

  if (!coreBridge || !tokenBridge) {
    throw new Error(
      `从 Foundry broadcast 结果里解析合约地址失败（core=${coreBridge}, token=${tokenBridge}）。`
    );
  }

  const testErc20 = exists(testTokenRun)
    ? fromForgeRun(testTokenRun, "deployedTokenAddress")
    : undefined;

  return { coreBridge, tokenBridge, testErc20 };
}
