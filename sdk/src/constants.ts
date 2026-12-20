import { PublicKey } from "@solana/web3.js";

/**
 * The Althea program. This is the address in anchor/Anchor.toml; pass your
 * own `programId` in the client options if you deploy under another one.
 */
export const DEFAULT_PROGRAM_ID = new PublicKey("3db7CQ7EgBdoRmUjsVxW8wecsiBahEqPJES3ygyvzeUa");

/** The Solana Attestation Service program (same on devnet and mainnet). */
export const SAS_PROGRAM_ID = new PublicKey("22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG");

/** Program address seeds. Must match anchor/programs/althea/src/state.rs. */
export const SEEDS = {
  config: Buffer.from("config"),
  nullifier: Buffer.from("nullifier"),
  attestation: Buffer.from("attestation"),
  sasAuthority: Buffer.from("sas-authority"),
} as const;

/** The dApp id meaning "not tied to any one dApp": 32 zero bytes. */
export const GLOBAL_DAPP_ID = new Uint8Array(32);

/**
 * Longest attestation lifetime the program lets its authority configure.
 * Attestations are short-lived on purpose: each renewal needs a fresh
 * identity check, which is how Althea notices when a person's status changes.
 */
export const MAX_VALIDITY_DAYS = 365;

/** Suggested policy for a new deployment: re-check roughly every two months. */
export const DEFAULT_VALIDITY_DAYS = 60;

/**
 * Suggested limit on a credential's age when its proof is submitted. Long
 * enough for a phone to prove and the user to approve in their wallet, short
 * enough that nobody can sit on a credential and use it later.
 */
export const DEFAULT_CREDENTIAL_MAX_AGE_SECS = 1800;

/**
 * Compute budget requested for a verification.
 *
 * A verification measures about 136,000 units, whether it creates an
 * attestation or renews one, so this leaves roughly 50% headroom. It is
 * requested explicitly because a priority fee is charged on the limit
 * asked for, not on what is used.
 */
export const VERIFY_COMPUTE_UNITS = 200_000;

/** Names and layout of the Althea SAS schema. Must match anchor/.../sas.rs. */
export const SAS_CREDENTIAL_NAME = "Althea";
export const SAS_SCHEMA_NAME = "Althea Verified Adult";
export const SAS_SCHEMA_VERSION = 1;
export const SAS_SCHEMA_DESCRIPTION =
  "Wallet holder proved in zero knowledge that they are a verified Nigerian adult.";
export const SAS_SCHEMA_FIELDS = ["version", "dapp_id", "issued_at"];
/** SAS type codes: 0 = U8, 13 = VecU8, 8 = I64. */
export const SAS_SCHEMA_LAYOUT = Uint8Array.from([0, 13, 8]);
