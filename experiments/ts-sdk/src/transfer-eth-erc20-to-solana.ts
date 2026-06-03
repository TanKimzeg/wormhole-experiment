import { NodeHttpTransport } from "@improbable-eng/grpc-web-node-http-transport";
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import {
  Connection,
  PublicKey,
  TokenAccountsFilter,
  Transaction,
} from "@solana/web3.js";
import {
  CHAIN_ID_ETH,
  CHAIN_ID_SOLANA,
  approveEth,
  getEmitterAddressEth,
  getForeignAssetSolana,
  getSignedVAAWithRetry,
  parseSequenceFromLogEth,
  postVaaSolana,
  transferFromEth,
  tryNativeToUint8Array,
} from "@certusone/wormhole-sdk";
import { parseUnits } from "@ethersproject/units";
import { ethers } from "ethers";
import { DEFAULT_CONFIG } from "./local-config.js";
import { readEvmAddressesFromForgeBroadcast } from "./evm-addresses.js";
import { getUnlockedEvmSigner } from "./evm-signer.js";
import { loadSolanaKeypair } from "./solana-wallet.js";
import { completeWrappedSolitaireInstruction } from "./solana-token-bridge-solitaire.js";

const INIT_EVM_CHAIN_ID = Number(process.env.INIT_EVM_CHAIN_ID ?? 1337);

async function ensureAta(
  connection: Connection,
  payer: any,
  mint: PublicKey
): Promise<PublicKey> {
  const ata = await getAssociatedTokenAddress(mint, payer.publicKey);
  const info = await connection.getAccountInfo(ata);
  if (info) return ata;

  const tx = new Transaction().add(
    await createAssociatedTokenAccountInstruction(
      payer.publicKey,
      ata,
      payer.publicKey,
      mint
    )
  );
  const { blockhash } = await connection.getLatestBlockhash();
  tx.recentBlockhash = blockhash;
  tx.feePayer = payer.publicKey;
  tx.partialSign(payer);
  const sig = await connection.sendRawTransaction(tx.serialize());
  await connection.confirmTransaction(sig, "confirmed");
  return ata;
}

async function readSolanaBalanceUi(
  connection: Connection,
  owner: PublicKey,
  mint: string
): Promise<number> {
  const filter: TokenAccountsFilter = { programId: TOKEN_PROGRAM_ID };
  const results = await connection.getParsedTokenAccountsByOwner(owner, filter);
  for (const item of results.value) {
    const info: any = item.account.data.parsed.info;
    if (info?.mint === mint) {
      return info?.tokenAmount?.uiAmount ?? 0;
    }
  }
  return 0;
}

async function main() {
  const cfg = DEFAULT_CONFIG;
  const evm = readEvmAddressesFromForgeBroadcast(INIT_EVM_CHAIN_ID);
  const evmCore = cfg.evmCoreBridge ?? evm.coreBridge;
  const evmTokenBridge = cfg.evmTokenBridge ?? evm.tokenBridge;

  const erc20 = cfg.erc20Address ?? evm.testErc20;
  if (!erc20) {
    throw new Error(
      "没有 ERC20_ADDRESS。请先运行 yarn attest（会自动部署测试币并完成 attest）。"
    );
  }

  const connection = new Connection(cfg.solanaRpcUrl, "confirmed");
  const keypair = loadSolanaKeypair(cfg.solanaKeypairPath);
  const payerAddress = keypair.publicKey.toString();

  // Find wrapped mint on Solana (requires attest done)
  const foreignAsset = await getForeignAssetSolana(
    connection,
    cfg.solanaTokenBridge,
    CHAIN_ID_ETH,
    tryNativeToUint8Array(erc20, CHAIN_ID_ETH)
  );
  if (!foreignAsset) {
    throw new Error(
      "Solana 上还找不到该 ERC20 对应的 wrapped mint。请先运行 yarn attest。"
    );
  }

  const mintKey = new PublicKey(foreignAsset);
  const recipientAta = await ensureAta(connection, keypair, mintKey);

  const before = await readSolanaBalanceUi(
    connection,
    keypair.publicKey,
    foreignAsset
  );

  const signer = await getUnlockedEvmSigner(cfg.evmRpcUrl);
  const signerAddress = await signer.getAddress();

  // In local devnet, test token has 18 decimals
  const amount = parseUnits(cfg.amount ?? "1", 18);

  console.log("Transfer ERC20:", erc20);
  console.log("From EVM:", signerAddress);
  console.log("To Solana ATA:", recipientAta.toString());
  console.log("Amount:", cfg.amount ?? "1");

  await approveEth(evmTokenBridge, erc20, signer, amount);

  const receipt = await transferFromEth(
    evmTokenBridge,
    signer,
    erc20,
    amount,
    CHAIN_ID_SOLANA,
    tryNativeToUint8Array(recipientAta.toString(), CHAIN_ID_SOLANA)
  );

  const sequence = parseSequenceFromLogEth(receipt, evmCore);
  const emitter = getEmitterAddressEth(evmTokenBridge);
  console.log("Transfer sequence:", sequence);

  const { vaaBytes } = await getSignedVAAWithRetry(
    [cfg.guardianRpcUrl],
    CHAIN_ID_ETH,
    emitter,
    sequence,
    { transport: NodeHttpTransport() }
  );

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

  const redeemIx = completeWrappedSolitaireInstruction(
    cfg.solanaTokenBridge,
    cfg.solanaCoreBridge,
    payerAddress,
    vaaBytes
  );

  const redeemTx = new Transaction().add(redeemIx);
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  redeemTx.recentBlockhash = blockhash;
  redeemTx.feePayer = keypair.publicKey;

  redeemTx.partialSign(keypair);
  const sig = await connection.sendRawTransaction(redeemTx.serialize());
  await connection.confirmTransaction(sig, "confirmed");
  console.log("completeWrapped (solitaire) tx:", sig);

  const after = await readSolanaBalanceUi(
    connection,
    keypair.publicKey,
    foreignAsset
  );

  console.log(`Solana wrapped balance: ${before} -> ${after}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
