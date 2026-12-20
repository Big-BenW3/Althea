/**
 * Builders for the Althea program's instructions.
 *
 * These are plain functions: they take every address they need and return a
 * `TransactionInstruction`, with no network access. That keeps them usable
 * in tests, in a backend script and in a browser alike.
 *
 * Instruction data is Anchor's layout: an 8-byte tag,
 * `sha256("global:<instruction name>")[..8]`, followed by the arguments in
 * Borsh order. Fixed-size byte arrays are written as-is; `u32` is
 * little-endian.
 */

import {
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  type AccountMeta,
} from "@solana/web3.js";
import { DEFAULT_PROGRAM_ID, SAS_PROGRAM_ID } from "./constants.js";
import { concat, dappIdBytes, i64le, packProof, toBytes32, u32le } from "./encoding.js";
import { AltheaError } from "./errors.js";
import {
  attestationAddress,
  configAddress,
  nullifierAddress,
  sasAttestationAddress,
  sasAuthorityAddress,
  sasEventAuthorityAddress,
} from "./pdas.js";
import type { DappId, Groth16Proof, IdentityProof } from "./types.js";

/** Anchor instruction tags, in the order they appear in the program. */
export const INSTRUCTION_TAGS = {
  initialize: Uint8Array.from([175, 175, 109, 31, 13, 152, 155, 237]),
  setIssuerKey: Uint8Array.from([92, 108, 67, 167, 219, 60, 4, 103]),
  setSasAccounts: Uint8Array.from([52, 205, 197, 19, 221, 26, 155, 211]),
  setAuthority: Uint8Array.from([133, 250, 37, 21, 110, 163, 26, 121]),
  setPolicy: Uint8Array.from([40, 133, 12, 157, 235, 202, 2, 132]),
  verifyAndAttest: Uint8Array.from([166, 213, 47, 23, 170, 50, 161, 170]),
  revokeAttestation: Uint8Array.from([12, 156, 103, 161, 194, 246, 211, 179]),
  reinstateAttestation: Uint8Array.from([174, 166, 63, 168, 164, 157, 225, 5]),
} as const;

/** The BPF loader account that holds a program's upgrade authority. */
const BPF_UPGRADEABLE_LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

function readonly(pubkey: PublicKey): AccountMeta {
  return { pubkey, isSigner: false, isWritable: false };
}
function writable(pubkey: PublicKey): AccountMeta {
  return { pubkey, isSigner: false, isWritable: true };
}
function signer(pubkey: PublicKey, isWritable = false): AccountMeta {
  return { pubkey, isSigner: true, isWritable };
}

/** The program's upgrade record, which `initialize` checks the signer against. */
export function programDataAddress(programId: PublicKey = DEFAULT_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([programId.toBuffer()], BPF_UPGRADEABLE_LOADER)[0];
}

/**
 * One-time setup, callable only by the program's upgrade authority.
 *
 * `issuerAx` / `issuerAy` come from the backend's `GET /api/issuer` as
 * decimal strings and are stored as 32-byte big-endian numbers.
 *
 * `validityDays` is how long every attestation lasts, and
 * `credentialMaxAgeSecs` how recent a credential must be at submission. Both
 * can be changed later with `setPolicyInstruction`.
 */
export function initializeInstruction(params: {
  authority: PublicKey;
  issuerAx: string | bigint;
  issuerAy: string | bigint;
  sasCredential: PublicKey;
  sasSchema: PublicKey;
  validityDays: number;
  credentialMaxAgeSecs: number;
  programId?: PublicKey;
}): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_PROGRAM_ID;
  return new TransactionInstruction({
    programId,
    keys: [
      writable(configAddress(programId)),
      readonly(sasAuthorityAddress(programId)),
      signer(params.authority, true),
      readonly(programId),
      readonly(programDataAddress(programId)),
      readonly(SystemProgram.programId),
    ],
    data: Buffer.from(
      concat(
        INSTRUCTION_TAGS.initialize,
        toBytes32(params.issuerAx),
        toBytes32(params.issuerAy),
        params.sasCredential.toBytes(),
        params.sasSchema.toBytes(),
        u32le(params.validityDays),
        u32le(params.credentialMaxAgeSecs),
      ),
    ),
  });
}

/**
 * Changes how long attestations last and how fresh a credential must be.
 * Config authority only. Attestations already issued keep their expiry.
 */
export function setPolicyInstruction(params: {
  authority: PublicKey;
  validityDays: number;
  credentialMaxAgeSecs: number;
  programId?: PublicKey;
}): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_PROGRAM_ID;
  return new TransactionInstruction({
    programId,
    keys: [writable(configAddress(programId)), signer(params.authority)],
    data: Buffer.from(
      concat(
        INSTRUCTION_TAGS.setPolicy,
        u32le(params.validityDays),
        u32le(params.credentialMaxAgeSecs),
      ),
    ),
  });
}

/** Replaces the issuer key. Config authority only. */
export function setIssuerKeyInstruction(params: {
  authority: PublicKey;
  issuerAx: string | bigint;
  issuerAy: string | bigint;
  programId?: PublicKey;
}): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_PROGRAM_ID;
  return new TransactionInstruction({
    programId,
    keys: [writable(configAddress(programId)), signer(params.authority)],
    data: Buffer.from(
      concat(
        INSTRUCTION_TAGS.setIssuerKey,
        toBytes32(params.issuerAx),
        toBytes32(params.issuerAy),
      ),
    ),
  });
}

/** Points the program at a different SAS credential and schema. */
export function setSasAccountsInstruction(params: {
  authority: PublicKey;
  sasCredential: PublicKey;
  sasSchema: PublicKey;
  programId?: PublicKey;
}): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_PROGRAM_ID;
  return new TransactionInstruction({
    programId,
    keys: [writable(configAddress(programId)), signer(params.authority)],
    data: Buffer.from(
      concat(
        INSTRUCTION_TAGS.setSasAccounts,
        params.sasCredential.toBytes(),
        params.sasSchema.toBytes(),
      ),
    ),
  });
}

/** Hands the program's settings to another address. */
export function setAuthorityInstruction(params: {
  authority: PublicKey;
  newAuthority: PublicKey;
  programId?: PublicKey;
}): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_PROGRAM_ID;
  return new TransactionInstruction({
    programId,
    keys: [writable(configAddress(programId)), signer(params.authority)],
    data: Buffer.from(
      concat(INSTRUCTION_TAGS.setAuthority, params.newAuthority.toBytes()),
    ),
  });
}

/**
 * Verifies an identity proof and issues or renews the wallet's attestation.
 *
 * The public signals are not sent: the program rebuilds them from its own
 * config (the issuer key) and the signer (the wallet). Only the nullifier and
 * the credential's issue time are passed in, and the proof fails unless both
 * are exactly what the proof was made with. There is no way to ask for a
 * particular expiry: the program applies its own.
 */
export function verifyAndAttestInstruction(params: {
  wallet: PublicKey;
  proof: Groth16Proof;
  /** Public signal 0 of the proof, as a decimal string or 32 bytes. */
  nullifier: string | bigint | Uint8Array;
  /** Public signal 5 of the proof: when the identity was confirmed. */
  issuedAt: number | bigint | string;
  sasCredential: PublicKey;
  sasSchema: PublicKey;
  dappId?: DappId;
  programId?: PublicKey;
}): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_PROGRAM_ID;
  const nullifier =
    params.nullifier instanceof Uint8Array
      ? params.nullifier
      : toBytes32(params.nullifier);
  if (nullifier.length !== 32) throw new RangeError("A nullifier is 32 bytes");

  const dappId = dappIdBytes(params.dappId);
  const issuedAt = BigInt(params.issuedAt);
  if (issuedAt <= 0n) {
    throw new AltheaError("invalid_input", "issuedAt must be a positive Unix time.");
  }

  // The attestation record's address is also the SAS nonce, which is what
  // gives each (wallet, dApp) pair its own SAS attestation.
  const attestationRecord = attestationAddress(params.wallet, dappId, programId);

  return new TransactionInstruction({
    programId,
    keys: [
      readonly(configAddress(programId)),
      writable(nullifierAddress(nullifier, programId)),
      writable(attestationRecord),
      signer(params.wallet, true),
      readonly(sasAuthorityAddress(programId)),
      readonly(params.sasCredential),
      readonly(params.sasSchema),
      writable(sasAttestationAddress(params.sasCredential, params.sasSchema, attestationRecord)),
      readonly(sasEventAuthorityAddress()),
      readonly(SAS_PROGRAM_ID),
      readonly(SystemProgram.programId),
    ],
    data: Buffer.from(
      concat(
        INSTRUCTION_TAGS.verifyAndAttest,
        packProof(params.proof),
        nullifier,
        dappId,
        i64le(issuedAt),
      ),
    ),
  });
}

/** Convenience wrapper: takes a proof straight from `generateProof`. */
export function verifyAndAttestInstructionFromProof(
  identityProof: IdentityProof,
  params: Omit<Parameters<typeof verifyAndAttestInstruction>[0], "proof" | "nullifier" | "issuedAt">,
): TransactionInstruction {
  const nullifier = identityProof.publicSignals[0];
  const issuedAt = identityProof.publicSignals[5];
  if (nullifier === undefined || issuedAt === undefined) {
    throw new AltheaError("proof_failed", "The proof is missing public signals.");
  }
  return verifyAndAttestInstruction({
    ...params,
    proof: identityProof.proof,
    nullifier,
    issuedAt,
  });
}

/** Both revocation instructions take the same accounts and arguments. */
function revocationInstruction(
  tag: Uint8Array,
  params: {
    authority: PublicKey;
    wallet: PublicKey;
    sasCredential: PublicKey;
    sasSchema: PublicKey;
    dappId?: DappId;
    programId?: PublicKey;
  },
): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_PROGRAM_ID;
  const dappId = dappIdBytes(params.dappId);
  const attestationRecord = attestationAddress(params.wallet, dappId, programId);

  return new TransactionInstruction({
    programId,
    keys: [
      readonly(configAddress(programId)),
      signer(params.authority),
      writable(attestationRecord),
      writable(params.wallet),
      readonly(sasAuthorityAddress(programId)),
      readonly(params.sasCredential),
      writable(sasAttestationAddress(params.sasCredential, params.sasSchema, attestationRecord)),
      readonly(sasEventAuthorityAddress()),
      readonly(SAS_PROGRAM_ID),
      readonly(SystemProgram.programId),
    ],
    data: Buffer.from(concat(tag, dappId)),
  });
}

/** Revokes one wallet's attestation for one dApp. Config authority only. */
export function revokeAttestationInstruction(
  params: Parameters<typeof revocationInstruction>[1],
): TransactionInstruction {
  return revocationInstruction(INSTRUCTION_TAGS.revokeAttestation, params);
}

/**
 * Lifts a revocation. The attestation comes back expired, so the wallet
 * must prove its identity again before it counts as verified.
 */
export function reinstateAttestationInstruction(
  params: Parameters<typeof revocationInstruction>[1],
): TransactionInstruction {
  return revocationInstruction(INSTRUCTION_TAGS.reinstateAttestation, params);
}
