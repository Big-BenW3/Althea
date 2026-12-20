import type { Connection, PublicKey, Transaction } from "@solana/web3.js";

export type IdType = "NIN" | "BVN";

/** What the user types in. Sent once to the Althea backend, never stored. */
export interface IdentityDetails {
  idType: IdType;
  /** The 11-digit NIN or BVN. */
  idNumber: string;
  /** Date of birth, YYYY-MM-DD. */
  dob: string;
}

/**
 * The signed credential the backend returns. Keep it in memory only and
 * pass it straight to `generateProof`. It contains no id number, but it is
 * what lets its holder prove this identity, so treat it like a password.
 */
export interface Credential {
  version: number;
  idHash: string;
  idType: number;
  age: number;
  /** When the identity provider confirmed the person (Unix seconds). */
  issuedAt: number;
  signature: { R8x: string; R8y: string; S: string };
  issuer: { Ax: string; Ay: string };
}

/** A Groth16 proof as snarkjs returns it. */
export interface Groth16Proof {
  pi_a: string[];
  pi_b: string[][];
  pi_c: string[];
  protocol?: string;
  curve?: string;
}

/**
 * A proof ready to submit. `publicSignals` are, in order:
 * nullifier, issuerAx, issuerAy, walletHi, walletLo, issuedAt.
 */
export interface IdentityProof {
  proof: Groth16Proof;
  publicSignals: string[];
}

/** Where to load the circuit files from. Paths in Node, URLs in a browser. */
export interface CircuitArtifacts {
  /** althea.wasm */
  wasm: string;
  /** althea.zkey */
  zkey: string;
  /** The parsed contents of verification_key.json. */
  verificationKey: object;
}

/** The minimum a wallet must offer. Wallet-adapter wallets fit as they are. */
export interface WalletSigner {
  publicKey: PublicKey | null;
  signTransaction<T extends Transaction>(transaction: T): Promise<T>;
}

/** A dApp id: a public key, a base58 string, or 32 raw bytes. */
export type DappId = PublicKey | string | Uint8Array;

export interface AltheaOptions {
  /** Base URL of the Althea backend, e.g. https://api.example.com */
  backendUrl: string;
  connection: Connection;
  artifacts: CircuitArtifacts;
  /** Defaults to DEFAULT_PROGRAM_ID. */
  programId?: PublicKey;
  /** Replaceable network function, mainly for tests. */
  fetch?: typeof fetch;
}

export interface SubmitOptions {
  /** Which dApp the attestation is for. Defaults to the global id. */
  dappId?: DappId;
  // There is deliberately no validity option. How long an attestation lasts
  // is a setting of the program, so the person submitting cannot choose it.
}

export interface SubmitResult {
  signature: string;
  attestationRecord: PublicKey;
  sasAttestation: PublicKey;
}

export interface AttestationStatus {
  /** The one answer most dApps need. */
  verified: boolean;
  /** Why `verified` is false, when it is. */
  reason?: "not_found" | "revoked" | "expired";
  issuedAt?: Date;
  /** Null when the attestation never expires. */
  expiresAt?: Date | null;
  revoked?: boolean;
  /** How many times this wallet has proven its identity for this dApp. */
  issueCount?: number;
  /** Address of the on-chain record. */
  address: PublicKey;
}
