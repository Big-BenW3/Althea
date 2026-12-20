/**
 * Readers for the accounts Althea and SAS own.
 *
 * Anchor accounts start with an 8-byte tag, `sha256("account:<Name>")[..8]`,
 * which is checked here so a wrong address fails loudly instead of decoding
 * into nonsense. SAS accounts use a single-byte tag instead.
 */

import { PublicKey } from "@solana/web3.js";
import { AltheaError } from "./errors.js";

/** `sha256("account:ProgramConfig")[..8]` and friends. */
const CONFIG_TAG = Uint8Array.from([196, 210, 90, 231, 144, 149, 140, 63]);
const NULLIFIER_TAG = Uint8Array.from([56, 18, 57, 175, 69, 202, 189, 70]);
const ATTESTATION_TAG = Uint8Array.from([33, 137, 13, 193, 39, 232, 216, 63]);

/** SAS account tags (the first byte of the account's data). */
const SAS_CREDENTIAL_TAG = 0;
const SAS_SCHEMA_TAG = 1;
const SAS_ATTESTATION_TAG = 2;

export interface ProgramConfig {
  authority: PublicKey;
  /** Issuer public key as the circuit sees it, 32 bytes big-endian each. */
  issuerAx: Uint8Array;
  issuerAy: Uint8Array;
  sasCredential: PublicKey;
  sasSchema: PublicKey;
  /** How long an attestation lasts, in days. */
  validityDays: number;
  /** How old a credential may be when its proof is submitted, in seconds. */
  credentialMaxAgeSecs: number;
  bump: number;
  sasAuthorityBump: number;
}

export interface NullifierRecord {
  wallet: PublicKey;
  firstVerifiedAt: Date;
  bump: number;
}

export interface AttestationRecord {
  wallet: PublicKey;
  dappId: Uint8Array;
  issuedAt: Date;
  /** Null when the attestation never expires. */
  expiresAt: Date | null;
  revoked: boolean;
  issueCount: number;
  bump: number;
}

/** A SAS attestation account, as any SAS-aware app would read it. */
export interface SasAttestation {
  nonce: PublicKey;
  credential: PublicKey;
  schema: PublicKey;
  /** Raw schema-shaped bytes. Use `decodeAltheaSasData` for Althea's. */
  data: Uint8Array;
  /** Who signed it: Althea's `sas-authority` address. */
  signer: PublicKey;
  expiry: Date | null;
  tokenAccount: PublicKey;
}

/** A cursor over account bytes. Throws rather than reading past the end. */
class Reader {
  private offset = 0;
  constructor(private readonly data: Uint8Array) {}

  bytes(length: number): Uint8Array {
    const end = this.offset + length;
    if (end > this.data.length) {
      throw new AltheaError("transaction_failed", "The account data ended unexpectedly.");
    }
    const slice = this.data.subarray(this.offset, end);
    this.offset = end;
    return slice;
  }

  pubkey(): PublicKey {
    return new PublicKey(this.bytes(32));
  }

  u8(): number {
    return this.bytes(1)[0]!;
  }

  bool(): boolean {
    return this.u8() === 1;
  }

  u32(): number {
    const bytes = this.bytes(4);
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  }

  i64(): bigint {
    const bytes = this.bytes(8);
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigInt64(0, true);
  }
}

function expectTag(data: Uint8Array, tag: Uint8Array, name: string): Reader {
  const found = data.subarray(0, tag.length);
  if (tag.some((byte, i) => found[i] !== byte)) {
    throw new AltheaError("transaction_failed", `That account is not ${name}.`);
  }
  const reader = new Reader(data);
  reader.bytes(tag.length);
  return reader;
}

/** Unix seconds to a Date, with zero meaning "never". */
function timestamp(seconds: bigint): Date | null {
  return seconds === 0n ? null : new Date(Number(seconds) * 1000);
}

export function decodeProgramConfig(data: Uint8Array): ProgramConfig {
  const r = expectTag(data, CONFIG_TAG, "an Althea config");
  return {
    authority: r.pubkey(),
    issuerAx: r.bytes(32).slice(),
    issuerAy: r.bytes(32).slice(),
    sasCredential: r.pubkey(),
    sasSchema: r.pubkey(),
    validityDays: r.u32(),
    credentialMaxAgeSecs: r.u32(),
    bump: r.u8(),
    sasAuthorityBump: r.u8(),
  };
}

export function decodeNullifierRecord(data: Uint8Array): NullifierRecord {
  const r = expectTag(data, NULLIFIER_TAG, "an Althea nullifier record");
  return {
    wallet: r.pubkey(),
    firstVerifiedAt: new Date(Number(r.i64()) * 1000),
    bump: r.u8(),
  };
}

export function decodeAttestationRecord(data: Uint8Array): AttestationRecord {
  const r = expectTag(data, ATTESTATION_TAG, "an Althea attestation record");
  return {
    wallet: r.pubkey(),
    dappId: r.bytes(32).slice(),
    issuedAt: new Date(Number(r.i64()) * 1000),
    expiresAt: timestamp(r.i64()),
    revoked: r.bool(),
    issueCount: r.u32(),
    bump: r.u8(),
  };
}

export function decodeSasAttestation(data: Uint8Array): SasAttestation {
  if (data[0] !== SAS_ATTESTATION_TAG) {
    throw new AltheaError("transaction_failed", "That account is not a SAS attestation.");
  }
  const r = new Reader(data);
  r.bytes(1);
  const nonce = r.pubkey();
  const credential = r.pubkey();
  const schema = r.pubkey();
  const payload = r.bytes(r.u32()).slice();
  return {
    nonce,
    credential,
    schema,
    data: payload,
    signer: r.pubkey(),
    expiry: timestamp(r.i64()),
    tokenAccount: r.pubkey(),
  };
}

/**
 * Reads the three fields of Althea's SAS schema: version (U8),
 * dapp_id (VecU8) and issued_at (I64). Layout `[0, 13, 8]`.
 */
export function decodeAltheaSasData(data: Uint8Array): {
  version: number;
  dappId: Uint8Array;
  issuedAt: Date;
} {
  const r = new Reader(data);
  const version = r.u8();
  const dappId = r.bytes(r.u32()).slice();
  return { version, dappId, issuedAt: new Date(Number(r.i64()) * 1000) };
}

/** Field names and layout of a SAS schema, for checking a deployment. */
export function decodeSasSchema(data: Uint8Array): {
  credential: PublicKey;
  name: string;
  description: string;
  layout: Uint8Array;
  fieldNames: string[];
  isPaused: boolean;
  version: number;
} {
  if (data[0] !== SAS_SCHEMA_TAG) {
    throw new AltheaError("transaction_failed", "That account is not a SAS schema.");
  }
  const r = new Reader(data);
  r.bytes(1);
  const credential = r.pubkey();
  const text = () => new TextDecoder().decode(r.bytes(r.u32()));
  const name = text();
  const description = text();
  const layout = r.bytes(r.u32()).slice();
  const fieldNamesBytes = r.bytes(r.u32()).slice();
  const fieldNames: string[] = [];
  const names = new Reader(fieldNamesBytes);
  for (let i = 0; i < layout.length; i += 1) {
    fieldNames.push(new TextDecoder().decode(names.bytes(names.u32())));
  }
  return { credential, name, description, layout, fieldNames, isPaused: r.bool(), version: r.u8() };
}

/** Authority and authorized signers of a SAS credential. */
export function decodeSasCredential(data: Uint8Array): {
  authority: PublicKey;
  name: string;
  authorizedSigners: PublicKey[];
} {
  if (data[0] !== SAS_CREDENTIAL_TAG) {
    throw new AltheaError("transaction_failed", "That account is not a SAS credential.");
  }
  const r = new Reader(data);
  r.bytes(1);
  const authority = r.pubkey();
  const name = new TextDecoder().decode(r.bytes(r.u32()));
  const count = r.u32();
  const authorizedSigners: PublicKey[] = [];
  for (let i = 0; i < count; i += 1) authorizedSigners.push(r.pubkey());
  return { authority, name, authorizedSigners };
}
