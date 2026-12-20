/**
 * Every account address Althea uses is a program address derived from fixed
 * seeds, so both the client and the program can work it out independently.
 * The seeds here must match anchor/programs/althea/src/state.rs and the
 * Solana Attestation Service's own seeds.
 */

import { PublicKey } from "@solana/web3.js";
import { DEFAULT_PROGRAM_ID, SAS_PROGRAM_ID, SEEDS } from "./constants.js";
import { dappIdBytes, u32le } from "./encoding.js";
import type { DappId } from "./types.js";

/** The one settings account of a deployment. */
export function configAddress(programId: PublicKey = DEFAULT_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([SEEDS.config], programId)[0];
}

/**
 * The record that ties one identity to one wallet. Derived from the
 * nullifier, which is the only identity-shaped value that ever goes
 * on-chain, and which cannot be turned back into an id number.
 */
export function nullifierAddress(
  nullifier: Uint8Array,
  programId: PublicKey = DEFAULT_PROGRAM_ID,
): PublicKey {
  if (nullifier.length !== 32) throw new RangeError("A nullifier is 32 bytes");
  return PublicKey.findProgramAddressSync(
    [SEEDS.nullifier, Buffer.from(nullifier)],
    programId,
  )[0];
}

/** A wallet's attestation record for one dApp. This is what dApps read. */
export function attestationAddress(
  wallet: PublicKey,
  dappId?: DappId,
  programId: PublicKey = DEFAULT_PROGRAM_ID,
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [SEEDS.attestation, wallet.toBuffer(), Buffer.from(dappIdBytes(dappId))],
    programId,
  )[0];
}

/**
 * The address the program signs SAS calls with. It must be listed in the
 * credential's authorized signers, or SAS rejects the call (its error 5).
 */
export function sasAuthorityAddress(programId: PublicKey = DEFAULT_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([SEEDS.sasAuthority], programId)[0];
}

// ── Solana Attestation Service addresses ────────────────────────────────────

/** SAS credential: `["credential", authority, name]`. */
export function sasCredentialAddress(authority: PublicKey, name: string): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("credential"), authority.toBuffer(), Buffer.from(name, "utf8")],
    SAS_PROGRAM_ID,
  )[0];
}

/** SAS schema: `["schema", credential, name, version]`, version as one byte. */
export function sasSchemaAddress(
  credential: PublicKey,
  name: string,
  version = 1,
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from("schema"),
      credential.toBuffer(),
      Buffer.from(name, "utf8"),
      Buffer.from([version]),
    ],
    SAS_PROGRAM_ID,
  )[0];
}

/**
 * SAS attestation: `["attestation", credential, schema, nonce]`.
 * Althea uses the attestation record's own address as the nonce, which is
 * unique per wallet and dApp.
 */
export function sasAttestationAddress(
  credential: PublicKey,
  schema: PublicKey,
  nonce: PublicKey,
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("attestation"), credential.toBuffer(), schema.toBuffer(), nonce.toBuffer()],
    SAS_PROGRAM_ID,
  )[0];
}

/** SAS signs its own event log with this address. Needed when closing. */
export function sasEventAuthorityAddress(): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("__event_authority")],
    SAS_PROGRAM_ID,
  )[0];
}

/** Keeps `u32le` reachable for callers building raw SAS data. */
export { u32le };
