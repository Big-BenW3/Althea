/**
 * Conversions between snarkjs' decimal strings and the byte layouts the
 * on-chain program expects. Everything on-chain is 32-byte big-endian.
 */

import { PublicKey } from "@solana/web3.js";
import { AltheaError } from "./errors.js";
import type { DappId, Groth16Proof } from "./types.js";

/** Order of the BN254 scalar field. Public signals are numbers below this. */
export const FIELD_ORDER =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** A non-negative number as exactly 32 big-endian bytes. */
export function toBytes32(value: bigint | string): Uint8Array {
  const n = BigInt(value);
  if (n < 0n || n >= 1n << 256n) throw new RangeError("Value does not fit in 32 bytes");
  return Uint8Array.from(Buffer.from(n.toString(16).padStart(64, "0"), "hex"));
}

/** 32 big-endian bytes back to a number. */
export function fromBytes32(bytes: Uint8Array): bigint {
  return BigInt("0x" + Buffer.from(bytes).toString("hex"));
}

/**
 * Splits a wallet address into the two numbers the circuit takes: the first
 * 16 bytes and the last 16 bytes, each read as a big-endian integer.
 * Mirrors `wallet_limbs` in the program.
 */
export function walletLimbs(wallet: PublicKey): { hi: bigint; lo: bigint } {
  const bytes = wallet.toBytes();
  return {
    hi: fromBytes32(bytes.subarray(0, 16)),
    lo: fromBytes32(bytes.subarray(16, 32)),
  };
}

/**
 * Packs a snarkjs proof into the 256 bytes the program takes: A (64),
 * B (128), C (64).
 *
 * A and C are simply x then y. B is a point over a two-part field, and
 * snarkjs lists each coordinate as [c0, c1] while Solana's pairing syscall
 * wants c1 first, so each pair is swapped. Nothing is negated here; the
 * program does that itself.
 */
export function packProof(proof: Groth16Proof): Uint8Array {
  const a = proof.pi_a;
  const b = proof.pi_b;
  const c = proof.pi_c;
  if (a.length < 2 || b.length < 2 || c.length < 2 || b[0]!.length < 2 || b[1]!.length < 2) {
    throw new AltheaError("proof_failed", "The proof is not in the expected format.");
  }
  const parts = [
    a[0]!, a[1]!, //                       A: x, y
    b[0]![1]!, b[0]![0]!, //               B: x.c1, x.c0
    b[1]![1]!, b[1]![0]!, //                  y.c1, y.c0
    c[0]!, c[1]!, //                       C: x, y
  ];
  const packed = new Uint8Array(256);
  parts.forEach((part, i) => packed.set(toBytes32(part), i * 32));
  return packed;
}

/** Normalises any accepted dApp id form to 32 bytes. */
export function dappIdBytes(dappId: DappId | undefined): Uint8Array {
  if (dappId === undefined) return new Uint8Array(32);
  if (typeof dappId === "string") return new PublicKey(dappId).toBytes();
  if (dappId instanceof PublicKey) return dappId.toBytes();
  if (dappId.length !== 32) {
    throw new AltheaError("invalid_input", "A dApp id must be exactly 32 bytes.");
  }
  return Uint8Array.from(dappId);
}

/** A 32-bit unsigned number as 4 little-endian bytes. */
export function u32le(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}

/** A signed 64-bit number as 8 little-endian bytes (Borsh `i64`). */
export function i64le(value: number | bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigInt64(0, BigInt(value), true);
  return out;
}

/** Text as SAS and Borsh write it: 4-byte length, then UTF-8 bytes. */
export function lengthPrefixed(text: string | Uint8Array): Uint8Array {
  const bytes = typeof text === "string" ? new TextEncoder().encode(text) : text;
  return concat(u32le(bytes.length), bytes);
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
