import fs from "node:fs";
import { Keypair } from "@solana/web3.js";

export function loadSolanaKeypair(keypairPath: string): Keypair {
  const secret = JSON.parse(fs.readFileSync(keypairPath, "utf8")) as number[];
  return Keypair.fromSecretKey(Uint8Array.from(secret));
}
