/**
 * The issuer: turns a confirmed identity into a signed credential.
 *
 * Everything here uses the BN254 scalar field, Poseidon hashing and EdDSA
 * over BabyJubJub, because those are what the circuit can check cheaply.
 */

import { createHash } from "node:crypto";
// circomlibjs ships no type declarations; see src/circomlibjs.d.ts.
import { buildEddsa, buildPoseidon } from "circomlibjs";
import {
  CREDENTIAL_VERSION,
  DOMAIN_CREDENTIAL,
  ID_TYPE_CODE,
  MAXIMUM_AGE,
  MINIMUM_AGE,
  type IdType,
} from "./constants.js";

/** Order of the BN254 scalar field. Every circuit signal is a number below this. */
export const FIELD_ORDER =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** What the SDK receives. All numbers are decimal strings; they are too big for JSON numbers. */
export interface SignedCredential {
  version: number;
  idHash: string;
  idType: number;
  age: number;
  /** When the identity was confirmed (Unix seconds). Signed, and checked by the program. */
  issuedAt: number;
  signature: { R8x: string; R8y: string; S: string };
  issuer: { Ax: string; Ay: string };
}

export class Issuer {
  private constructor(
    private readonly eddsa: any,
    private readonly poseidon: any,
    private readonly privateKey: Buffer,
    private readonly pepper: bigint,
    /** Public key coordinates as decimal strings. Safe to publish. */
    readonly publicKey: { Ax: string; Ay: string },
  ) {}

  /** Builds the hash and signature engines. Takes about a second, so do it once at startup. */
  static async create(privateKey: Buffer, pepper: Buffer): Promise<Issuer> {
    if (privateKey.length !== 32) throw new Error("Issuer private key must be 32 bytes");
    if (pepper.length !== 32) throw new Error("Id hash pepper must be 32 bytes");

    const eddsa = await buildEddsa();
    const poseidon = await buildPoseidon();
    const [ax, ay] = eddsa.prv2pub(privateKey);

    // Reduce the 32-byte pepper to a field element. Hashing first keeps the
    // result uniform even though 2^256 is larger than the field.
    const pepperField =
      BigInt("0x" + createHash("sha256").update("althea-id-pepper").update(pepper).digest("hex")) %
      FIELD_ORDER;

    return new Issuer(eddsa, poseidon, privateKey, pepperField, {
      Ax: eddsa.F.toObject(ax).toString(),
      Ay: eddsa.F.toObject(ay).toString(),
    });
  }

  private hash(inputs: bigint[]): bigint {
    return this.poseidon.F.toObject(this.poseidon(inputs));
  }

  /**
   * One-way hash of an identity number.
   *
   * The pepper matters. An NIN or BVN is only 11 digits, so without a secret
   * anyone could hash all 100 billion possibilities and match them against
   * the nullifiers stored on-chain, unmasking every user. With the pepper,
   * that search needs a secret only this server holds.
   *
   * Consequence: the pepper can never change. A new pepper gives every
   * person a new nullifier, which would let them verify a second wallet.
   */
  hashId(idType: IdType, idNumber: string): bigint {
    if (!/^\d{11}$/.test(idNumber)) throw new Error("Id number must be exactly 11 digits");
    return this.hash([BigInt(idNumber), ID_TYPE_CODE[idType], this.pepper]);
  }

  /**
   * Signs a credential for an identity the provider has just confirmed.
   * The caller is responsible for that confirmation; this function only
   * refuses ages the circuit could never accept.
   *
   * `issuedAt` is the moment of that confirmation. It is signed into the
   * credential and exposed by every proof, and the program refuses
   * credentials older than a short window. That is what makes each
   * attestation, and each renewal, depend on a fresh provider check.
   */
  issue(idType: IdType, idNumber: string, age: number, issuedAt: number): SignedCredential {
    if (!Number.isInteger(age) || age < MINIMUM_AGE || age > MAXIMUM_AGE) {
      throw new Error(`Age must be a whole number from ${MINIMUM_AGE} to ${MAXIMUM_AGE}`);
    }
    if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0) {
      throw new Error("issuedAt must be a positive whole number of Unix seconds");
    }

    const idHash = this.hashId(idType, idNumber);
    const typeCode = ID_TYPE_CODE[idType];

    // Must match the Poseidon(5) "message" in the circuit, input for input.
    const message = this.hash([DOMAIN_CREDENTIAL, idHash, typeCode, BigInt(age), BigInt(issuedAt)]);
    const signature = this.eddsa.signPoseidon(this.privateKey, this.eddsa.F.e(message));

    return {
      version: CREDENTIAL_VERSION,
      idHash: idHash.toString(),
      idType: Number(typeCode),
      age,
      issuedAt,
      signature: {
        R8x: this.eddsa.F.toObject(signature.R8[0]).toString(),
        R8y: this.eddsa.F.toObject(signature.R8[1]).toString(),
        S: signature.S.toString(),
      },
      issuer: this.publicKey,
    };
  }
}
