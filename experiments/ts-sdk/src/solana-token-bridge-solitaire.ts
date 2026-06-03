import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  isBytes,
  parseAttestMetaVaa,
  parseTokenTransferVaa,
} from "@certusone/wormhole-sdk";

// NOTE:
// The Solana programs in this repo are built with `solitaire!` (borsh + 1-byte enum discriminant).
// However, `@certusone/wormhole-sdk@0.10.18` encodes token-bridge instructions using Anchor IDL
// (8-byte discriminator). That causes the on-chain program to fail borsh parsing with:
//   IoError ... Unexpected length of input
//
// These helpers build *solitaire-compatible* instructions for the local validator.

const TOKEN_METADATA_PROGRAM_ID = new PublicKey(
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"
);

function u16be(n: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n);
  return b;
}

function u64be(n: bigint | number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(typeof n === "number" ? BigInt(n) : n);
  return b;
}

function pda(programId: PublicKey, seeds: (Buffer | Uint8Array)[]): PublicKey {
  return PublicKey.findProgramAddressSync(seeds.map((s) => Buffer.from(s)), programId)[0];
}

// --- Wormhole core PDAs (bridge/program)
function derivePostedVaaKey(wormholeProgramId: PublicKey, hash: Buffer): PublicKey {
  // Seeds: ["PostedVAA", payload_hash]
  // See: wormhole/solana/bridge/program/src/accounts/posted_vaa.rs
  return pda(wormholeProgramId, [Buffer.from("PostedVAA"), hash]);
}

// --- Token Bridge PDAs (modules/token_bridge)
function deriveTokenBridgeConfigKey(tokenBridgeProgramId: PublicKey): PublicKey {
  // Derive<..., "config">
  return pda(tokenBridgeProgramId, [Buffer.from("config")]);
}

function deriveMintAuthorityKey(tokenBridgeProgramId: PublicKey): PublicKey {
  // Derive<Info, "mint_signer">
  return pda(tokenBridgeProgramId, [Buffer.from("mint_signer")]);
}

function deriveEndpointKey(
  tokenBridgeProgramId: PublicKey,
  emitterChain: number,
  emitterAddress: Buffer | Uint8Array
): PublicKey {
  // Seeds: [emitter_chain(u16be), emitter_address(32)]
  return pda(tokenBridgeProgramId, [u16be(emitterChain), Buffer.from(emitterAddress)]);
}

function deriveClaimKey(
  tokenBridgeProgramId: PublicKey,
  emitterAddress: Buffer | Uint8Array,
  emitterChain: number,
  sequence: bigint | number
): PublicKey {
  // Seeds: [emitter_address(32), emitter_chain(u16be), sequence(u64be)]
  // See: wormhole/solana/bridge/program/src/accounts/claim.rs
  return pda(tokenBridgeProgramId, [
    Buffer.from(emitterAddress),
    u16be(emitterChain),
    u64be(sequence),
  ]);
}

function deriveWrappedMintKey(
  tokenBridgeProgramId: PublicKey,
  tokenChain: number,
  tokenAddress: Buffer | Uint8Array
): PublicKey {
  // Seeds: ["wrapped", token_chain(u16be), token_address(32)]
  // See: wormhole/solana/modules/token_bridge/program/src/accounts.rs
  return pda(tokenBridgeProgramId, [
    Buffer.from("wrapped"),
    u16be(tokenChain),
    Buffer.from(tokenAddress),
  ]);
}

function deriveWrappedMetaKey(tokenBridgeProgramId: PublicKey, mint: PublicKey): PublicKey {
  // Seeds: ["meta", mint_pubkey]
  return pda(tokenBridgeProgramId, [Buffer.from("meta"), mint.toBuffer()]);
}

function deriveTokenMetadataKey(mint: PublicKey): PublicKey {
  // Metaplex metadata PDA: ["metadata", token_metadata_program_id, mint]
  return pda(TOKEN_METADATA_PROGRAM_ID, [
    Buffer.from("metadata"),
    TOKEN_METADATA_PROGRAM_ID.toBuffer(),
    mint.toBuffer(),
  ]);
}

export function createWrappedSolitaireInstruction(
  tokenBridgeProgramId: string,
  wormholeProgramId: string,
  payer: string,
  vaa: Uint8Array
): TransactionInstruction {
  const parsed = isBytes(vaa) ? parseAttestMetaVaa(vaa) : vaa;

  const tokenBridgePk = new PublicKey(tokenBridgeProgramId);
  const wormholePk = new PublicKey(wormholeProgramId);

  const mint = deriveWrappedMintKey(
    tokenBridgePk,
    parsed.tokenChain,
    parsed.tokenAddress
  );

  // Token Bridge `CreateWrapped` (solitaire) instruction index.
  // See: wormhole/solana/modules/token_bridge/program/src/lib.rs
  const ixIndex = 7;

  return new TransactionInstruction({
    programId: tokenBridgePk,
    keys: [
      { pubkey: new PublicKey(payer), isSigner: true, isWritable: true },
      { pubkey: deriveTokenBridgeConfigKey(tokenBridgePk), isSigner: false, isWritable: false },
      {
        pubkey: deriveEndpointKey(
          tokenBridgePk,
          parsed.emitterChain,
          parsed.emitterAddress
        ),
        isSigner: false,
        isWritable: false,
      },
      { pubkey: derivePostedVaaKey(wormholePk, parsed.hash), isSigner: false, isWritable: false },
      {
        pubkey: deriveClaimKey(
          tokenBridgePk,
          parsed.emitterAddress,
          parsed.emitterChain,
          parsed.sequence
        ),
        isSigner: false,
        isWritable: true,
      },
      { pubkey: mint, isSigner: false, isWritable: true },
      { pubkey: deriveWrappedMetaKey(tokenBridgePk, mint), isSigner: false, isWritable: true },
      { pubkey: deriveTokenMetadataKey(mint), isSigner: false, isWritable: true },
      { pubkey: deriveMintAuthorityKey(tokenBridgePk), isSigner: false, isWritable: false },

      // Remaining accounts for CPIs (metaplex metadata, etc.).
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: TOKEN_METADATA_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([ixIndex]),
  });
}

export function completeWrappedSolitaireInstruction(
  tokenBridgeProgramId: string,
  wormholeProgramId: string,
  payer: string,
  vaa: Uint8Array,
  feeRecipient?: string
): TransactionInstruction {
  const parsed = isBytes(vaa) ? parseTokenTransferVaa(vaa) : vaa;

  const tokenBridgePk = new PublicKey(tokenBridgeProgramId);
  const wormholePk = new PublicKey(wormholeProgramId);

  const mint = deriveWrappedMintKey(
    tokenBridgePk,
    parsed.tokenChain,
    parsed.tokenAddress
  );

  // Token Bridge `CompleteWrapped` (solitaire) instruction index.
  // See: wormhole/solana/modules/token_bridge/program/src/lib.rs
  const ixIndex = 3;

  const to = new PublicKey(parsed.to);
  const toFees = new PublicKey(feeRecipient ?? parsed.to);

  return new TransactionInstruction({
    programId: tokenBridgePk,
    keys: [
      { pubkey: new PublicKey(payer), isSigner: true, isWritable: true },
      { pubkey: deriveTokenBridgeConfigKey(tokenBridgePk), isSigner: false, isWritable: false },
      { pubkey: derivePostedVaaKey(wormholePk, parsed.hash), isSigner: false, isWritable: false },
      {
        pubkey: deriveClaimKey(
          tokenBridgePk,
          parsed.emitterAddress,
          parsed.emitterChain,
          parsed.sequence
        ),
        isSigner: false,
        isWritable: true,
      },
      {
        pubkey: deriveEndpointKey(
          tokenBridgePk,
          parsed.emitterChain,
          parsed.emitterAddress
        ),
        isSigner: false,
        isWritable: false,
      },
      { pubkey: to, isSigner: false, isWritable: true },
      { pubkey: toFees, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: true },
      { pubkey: deriveWrappedMetaKey(tokenBridgePk, mint), isSigner: false, isWritable: false },
      { pubkey: deriveMintAuthorityKey(tokenBridgePk), isSigner: false, isWritable: false },

      // Remaining accounts for CPIs (claim creation, etc.).
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([ixIndex]),
  });
}
