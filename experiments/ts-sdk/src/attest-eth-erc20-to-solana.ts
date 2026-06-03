import { NodeHttpTransport } from "@improbable-eng/grpc-web-node-http-transport";
import { Connection, LAMPORTS_PER_SOL, Transaction } from "@solana/web3.js";
import {
  CHAIN_ID_ETH,
  attestFromEth,
  getEmitterAddressEth,
  getSignedVAAWithRetry,
  parseSequenceFromLogEth,
  postVaaSolana,
} from "@certusone/wormhole-sdk";
import { ethers } from "ethers";
import { DEFAULT_CONFIG } from "./local-config.js";
import { readEvmAddressesFromForgeBroadcast } from "./evm-addresses.js";
import { getUnlockedEvmSigner } from "./evm-signer.js";
import { deployTestTokenIfMissing } from "./deploy-test-token.js";
import { loadSolanaKeypair } from "./solana-wallet.js";
import { createWrappedSolitaireInstruction } from "./solana-token-bridge-solitaire.js";

const INIT_EVM_CHAIN_ID = Number(process.env.INIT_EVM_CHAIN_ID ?? 1337);

async function airdropIfNeeded(connection: Connection, pubkey: any) {
  const bal = await connection.getBalance(pubkey, "confirmed");
  if (bal > 0.2 * LAMPORTS_PER_SOL) return;
  const sig = await connection.requestAirdrop(pubkey, 2 * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}

async function main() {
  const cfg = DEFAULT_CONFIG;

  // 1) Resolve EVM contracts from Foundry broadcast files
  const evm = readEvmAddressesFromForgeBroadcast(INIT_EVM_CHAIN_ID);
  const evmCore = cfg.evmCoreBridge ?? evm.coreBridge;
  const evmTokenBridge = cfg.evmTokenBridge ?? evm.tokenBridge;

  // 2) Make sure test token exists (optional; uses forge + unlocked sender)
  await deployTestTokenIfMissing(cfg.evmRpcUrl, INIT_EVM_CHAIN_ID);
  const evmAfter = readEvmAddressesFromForgeBroadcast(INIT_EVM_CHAIN_ID);
  const erc20 = cfg.erc20Address ?? evmAfter.testErc20;
  if (!erc20) {
    throw new Error(
      "没有拿到 ERC20_ADDRESS。你可以设置环境变量 ERC20_ADDRESS，或先成功运行 DeployTestToken forge script。"
    );
  }

  // 3) Create signer (unlocked account on Ganache)
  const signer = await getUnlockedEvmSigner(cfg.evmRpcUrl);

  // 4) Attest token on EVM
  console.log("Attesting ERC20:", erc20);
  const receipt = await attestFromEth(evmTokenBridge, signer, erc20);
  const sequence = parseSequenceFromLogEth(receipt, evmCore);
  const emitter = getEmitterAddressEth(evmTokenBridge);
  console.log("Attest sequence:", sequence);

  // 5) Fetch signed VAA from local guardian
  const { vaaBytes } = await getSignedVAAWithRetry(
    [cfg.guardianRpcUrl],
    CHAIN_ID_ETH,
    emitter,
    sequence,
    { transport: NodeHttpTransport() }
  );
  console.log("VAA bytes:", Buffer.from(vaaBytes).toString("hex").slice(0, 16) + "...");

  // 6) Post VAA to Solana core and create wrapped mint
  const connection = new Connection(cfg.solanaRpcUrl, "confirmed");
  const keypair = loadSolanaKeypair(cfg.solanaKeypairPath);
  await airdropIfNeeded(connection, keypair.publicKey);

  const payerAddress = keypair.publicKey.toString();

  await postVaaSolana(
    connection,
    async (tx) => {
      tx.partialSign(keypair);
      return tx;
    },
    cfg.solanaCoreBridge,
    payerAddress,
    Buffer.from(vaaBytes)
  );

  // 7) Create wrapped mint on Solana (solitaire encoding)
  const ix = createWrappedSolitaireInstruction(
    cfg.solanaTokenBridge,
    cfg.solanaCoreBridge,
    payerAddress,
    vaaBytes
  );

  console.log(
    "createWrapped ix data:",
    Buffer.from(ix.data).toString("hex"),
    "len=",
    ix.data.length
  );

  const tx = new Transaction().add(ix);
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = keypair.publicKey;

  try {
    tx.partialSign(keypair);
    const sig = await connection.sendRawTransaction(tx.serialize());
    await connection.confirmTransaction(sig, "confirmed");
    console.log("createWrapped (solitaire) tx:", sig);
  } catch (e: any) {
    // In unclean env, token might already be attested.
    console.log(
      "createWrapped 可能已执行过或环境未清理（可忽略）:",
      e?.message ?? e
    );
    try {
      if (typeof e?.getLogs === "function") {
        console.log("Solana logs:\n" + (await e.getLogs()).join("\n"));
      }
    } catch {
      // ignore
    }
  }

  console.log("Done. 下一步运行: yarn transfer");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
