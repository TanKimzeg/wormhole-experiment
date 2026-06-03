import { NodeHttpTransport } from "@improbable-eng/grpc-web-node-http-transport";
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import {
  CHAIN_ID_ETH,
  getEmitterAddressEth,
  getSignedVAAWithRetry,
  parseSequenceFromLogEth,
  parseVaa,
  postVaaSolana,
} from "@certusone/wormhole-sdk";
import { IWormhole__factory } from "@certusone/wormhole-sdk/lib/cjs/ethers-contracts/index.js";
import { DEFAULT_CONFIG } from "./local-config.js";
import { readEvmAddressesFromForgeBroadcast } from "./evm-addresses.js";
import { getUnlockedEvmSigner } from "./evm-signer.js";
import { loadSolanaKeypair } from "./solana-wallet.js";

const INIT_EVM_CHAIN_ID = Number(process.env.INIT_EVM_CHAIN_ID ?? 1337);
const DEFAULT_CONSISTENCY_LEVEL = 1;

async function airdropIfNeeded(connection: Connection, pubkey: PublicKey) {
  const bal = await connection.getBalance(pubkey, "confirmed");
  if (bal > 0.2 * LAMPORTS_PER_SOL) return;
  const sig = await connection.requestAirdrop(pubkey, 2 * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}

function derivePostedVaaKey(wormholeProgramId: PublicKey, hash: Buffer): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("PostedVAA"), Buffer.from(hash)],
    wormholeProgramId
  )[0];
}

async function main() {
  const cfg = DEFAULT_CONFIG;
  const evm = readEvmAddressesFromForgeBroadcast(INIT_EVM_CHAIN_ID);
  const evmCore = cfg.evmCoreBridge ?? evm.coreBridge;

  const signer = await getUnlockedEvmSigner(cfg.evmRpcUrl);
  const signerAddress = await signer.getAddress();

  const wormhole = IWormhole__factory.connect(evmCore, signer);
  const messageFee = await wormhole.messageFee();

  const nonce = Number(process.env.NONCE ?? Math.floor(Date.now() / 1000));
  const consistencyLevel = Number(
    process.env.CONSISTENCY_LEVEL ?? DEFAULT_CONSISTENCY_LEVEL
  );

  const payloadText =
    process.env.PAYLOAD ?? process.env.MESSAGE ?? "local-devnet message";
  const payload = Buffer.from(
    JSON.stringify({
      from: signerAddress,
      note: payloadText,
      ts: new Date().toISOString(),
    })
  );

  console.log("Publishing message on EVM core bridge...");
  const tx = await wormhole.publishMessage(nonce, payload, consistencyLevel, {
    value: messageFee,
  });
  const receipt = await tx.wait();
  const sequence = parseSequenceFromLogEth(receipt, evmCore);
  const emitter = getEmitterAddressEth(signerAddress);

  console.log("Message sequence:", sequence);
  console.log("Message payload:", payloadText);
  console.log("Message fee (wei):", messageFee.toString());

  const { vaaBytes } = await getSignedVAAWithRetry(
    [cfg.guardianRpcUrl],
    CHAIN_ID_ETH,
    emitter,
    sequence,
    { transport: NodeHttpTransport() }
  );

  const connection = new Connection(cfg.solanaRpcUrl, "confirmed");
  const keypair = loadSolanaKeypair(cfg.solanaKeypairPath);
  await airdropIfNeeded(connection, keypair.publicKey);

  await postVaaSolana(
    connection,
    async (vaaTx) => {
      vaaTx.partialSign(keypair);
      return vaaTx;
    },
    cfg.solanaCoreBridge,
    keypair.publicKey.toString(),
    Buffer.from(vaaBytes)
  );

  const parsed = parseVaa(vaaBytes);
  const postedVaa = derivePostedVaaKey(
    new PublicKey(cfg.solanaCoreBridge),
    Buffer.from(parsed.hash)
  );

  const accountInfo = await connection.getAccountInfo(postedVaa, "confirmed");
  if (!accountInfo) {
    throw new Error(`Posted VAA account not found: ${postedVaa.toBase58()}`);
  }

  console.log("Posted VAA account:", postedVaa.toBase58());
  console.log("Payload hex:", Buffer.from(parsed.payload).toString("hex"));
  console.log("Done. VAA has been posted to Solana core bridge.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
