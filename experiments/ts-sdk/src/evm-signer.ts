import { ethers } from "ethers";

function isTransientRpcError(e: any): boolean {
  const code = String(e?.code ?? "");
  const msg = String(e?.message ?? "");
  return (
    code === "SERVER_ERROR" ||
    code === "NETWORK_ERROR" ||
    msg.includes("ECONNRESET") ||
    msg.includes("ETIMEDOUT") ||
    msg.includes("EPIPE") ||
    msg.includes("missing response")
  );
}

export async function getUnlockedEvmSigner(
  rpcUrl: string
): Promise<ethers.Signer> {
  const provider = new ethers.providers.JsonRpcProvider({
    url: rpcUrl,
    timeout: 30_000,
  });

  let lastError: any;
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      const accounts = (await provider.listAccounts()) as string[];
      if (!accounts.length) {
        throw new Error(
          `EVM RPC ${rpcUrl} 没有返回任何 accounts。请确认 Ganache 正在跑，并且是 unlocked accounts 模式。`
        );
      }
      return provider.getSigner(accounts[0]);
    } catch (e: any) {
      lastError = e;
      if (!isTransientRpcError(e) || attempt === 10) break;
      await new Promise((r) => setTimeout(r, Math.min(250 * attempt, 2000)));
    }
  }

  throw lastError ?? new Error(`无法连接 EVM RPC: ${rpcUrl}`);
}
