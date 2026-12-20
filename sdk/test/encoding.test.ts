/**
 * Unit tests for the parts that have to agree with the program byte for
 * byte: field encoding, proof packing, address derivation and instruction
 * data. A mistake in any of these shows up on-chain as an unexplained
 * failure, so each one is pinned here.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import {
  concat,
  dappIdBytes,
  FIELD_ORDER,
  fromBytes32,
  i64le,
  lengthPrefixed,
  packProof,
  toBytes32,
  u32le,
  walletLimbs,
} from "../src/encoding.js";
import {
  attestationAddress,
  configAddress,
  nullifierAddress,
  sasAuthorityAddress,
  sasEventAuthorityAddress,
} from "../src/pdas.js";
import {
  initializeInstruction,
  INSTRUCTION_TAGS,
  programDataAddress,
  verifyAndAttestInstruction,
} from "../src/instructions.js";
import { createSchemaInstruction } from "../src/sas-admin.js";
import { DEFAULT_PROGRAM_ID, SAS_PROGRAM_ID } from "../src/constants.js";
import { AltheaError } from "../src/errors.js";

/** A proof whose coordinates are small distinct numbers, easy to check. */
const SAMPLE_PROOF = {
  pi_a: ["1", "2", "1"],
  pi_b: [
    ["3", "4"],
    ["5", "6"],
    ["1", "0"],
  ],
  pi_c: ["7", "8", "1"],
};

describe("field encoding", () => {
  it("writes numbers as 32 big-endian bytes", () => {
    assert.deepEqual(toBytes32(1n), Uint8Array.from([...new Array(31).fill(0), 1]));
    assert.equal(Buffer.from(toBytes32(255n)).toString("hex").slice(-2), "ff");
    assert.equal(toBytes32("12345").length, 32);
  });

  it("round-trips through fromBytes32", () => {
    const value = FIELD_ORDER - 1n;
    assert.equal(fromBytes32(toBytes32(value)), value);
  });

  it("refuses numbers that do not fit", () => {
    assert.throws(() => toBytes32(1n << 256n), RangeError);
    assert.throws(() => toBytes32(-1n), RangeError);
  });

  it("writes u32 little-endian, as Borsh and SAS do", () => {
    assert.deepEqual(u32le(1), Uint8Array.from([1, 0, 0, 0]));
    assert.deepEqual(u32le(256), Uint8Array.from([0, 1, 0, 0]));
  });

  it("writes i64 little-endian, as Borsh does", () => {
    assert.deepEqual(i64le(1), Uint8Array.from([1, 0, 0, 0, 0, 0, 0, 0]));
    // 1,800,000,000 is 0x6b49d200, so the least significant byte comes first.
    assert.deepEqual(i64le(1_800_000_000n), Uint8Array.from([0x00, 0xd2, 0x49, 0x6b, 0, 0, 0, 0]));
    assert.deepEqual(i64le(-1), new Uint8Array(8).fill(255));
  });

  it("prefixes text with its byte length", () => {
    assert.deepEqual(lengthPrefixed("ab"), Uint8Array.from([2, 0, 0, 0, 97, 98]));
  });
});

describe("wallet limbs", () => {
  it("splits an address into two halves the circuit can hold", () => {
    const wallet = new PublicKey(Uint8Array.from({ length: 32 }, (_, i) => i + 1));
    const { hi, lo } = walletLimbs(wallet);

    // Each limb is 16 bytes, so both are well inside the field.
    assert.ok(hi < 1n << 128n);
    assert.ok(lo < 1n << 128n);
    assert.ok(hi < FIELD_ORDER && lo < FIELD_ORDER);

    // Putting them back together must give the address again.
    const rebuilt = concat(toBytes32(hi).subarray(16), toBytes32(lo).subarray(16));
    assert.deepEqual(new PublicKey(rebuilt), wallet);
  });

  it("gives different wallets different limbs", () => {
    const a = walletLimbs(SystemProgram.programId);
    const b = walletLimbs(SAS_PROGRAM_ID);
    assert.notEqual(`${a.hi}:${a.lo}`, `${b.hi}:${b.lo}`);
  });
});

describe("proof packing", () => {
  it("lays out A, B and C in 256 bytes", () => {
    const packed = packProof(SAMPLE_PROOF);
    assert.equal(packed.length, 256);
  });

  it("swaps each of B's coordinate pairs for the pairing syscall", () => {
    const packed = packProof(SAMPLE_PROOF);
    const word = (index: number) => fromBytes32(packed.subarray(index * 32, index * 32 + 32));

    assert.equal(word(0), 1n); // A.x
    assert.equal(word(1), 2n); // A.y
    assert.equal(word(2), 4n); // B.x.c1 comes before c0
    assert.equal(word(3), 3n); // B.x.c0
    assert.equal(word(4), 6n); // B.y.c1
    assert.equal(word(5), 5n); // B.y.c0
    assert.equal(word(6), 7n); // C.x
    assert.equal(word(7), 8n); // C.y
  });

  it("rejects a proof that is not shaped like Groth16 output", () => {
    assert.throws(
      () => packProof({ pi_a: ["1"], pi_b: [], pi_c: [] }),
      (error: unknown) => error instanceof AltheaError && error.code === "proof_failed",
    );
  });
});

describe("dApp ids", () => {
  it("defaults to the global id of 32 zero bytes", () => {
    assert.deepEqual(dappIdBytes(undefined), new Uint8Array(32));
  });

  it("accepts a key, a base58 string and raw bytes alike", () => {
    const key = new PublicKey("11111111111111111111111111111112");
    assert.deepEqual(dappIdBytes(key), key.toBytes());
    assert.deepEqual(dappIdBytes(key.toBase58()), key.toBytes());
    assert.deepEqual(dappIdBytes(key.toBytes()), key.toBytes());
  });

  it("refuses the wrong number of bytes", () => {
    assert.throws(
      () => dappIdBytes(new Uint8Array(31)),
      (error: unknown) => error instanceof AltheaError && error.code === "invalid_input",
    );
  });
});

describe("addresses", () => {
  it("derives each account from its own seeds", () => {
    const wallet = PublicKey.unique();
    const addresses = [
      configAddress(),
      nullifierAddress(new Uint8Array(32).fill(1)),
      attestationAddress(wallet),
      sasAuthorityAddress(),
    ].map((key) => key.toBase58());

    assert.equal(new Set(addresses).size, addresses.length);
  });

  it("gives each dApp its own attestation for the same wallet", () => {
    const wallet = PublicKey.unique();
    const global = attestationAddress(wallet);
    const perDapp = attestationAddress(wallet, PublicKey.unique());
    assert.notEqual(global.toBase58(), perDapp.toBase58());
  });

  it("matches the SAS event authority published in its interface", () => {
    assert.equal(
      sasEventAuthorityAddress().toBase58(),
      "DzSpKpST2TSyrxokMXchFz3G2yn5WEGoxzpGEUDjCX4g",
    );
  });

  it("derives program data from the upgradeable loader", () => {
    const expected = PublicKey.findProgramAddressSync(
      [DEFAULT_PROGRAM_ID.toBuffer()],
      new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"),
    )[0];
    assert.equal(programDataAddress().toBase58(), expected.toBase58());
  });

  it("refuses a nullifier that is not 32 bytes", () => {
    assert.throws(() => nullifierAddress(new Uint8Array(16)), RangeError);
  });
});

describe("instruction data", () => {
  it("builds initialize as a tag, four 32-byte values and the two policy numbers", () => {
    const authority = PublicKey.unique();
    const credential = PublicKey.unique();
    const schema = PublicKey.unique();
    const instruction = initializeInstruction({
      authority,
      issuerAx: "1",
      issuerAy: "2",
      sasCredential: credential,
      sasSchema: schema,
      validityDays: 60,
      credentialMaxAgeSecs: 1800,
    });

    assert.equal(instruction.data.length, 8 + 32 * 4 + 4 + 4);
    assert.deepEqual(
      new Uint8Array(instruction.data.subarray(0, 8)),
      INSTRUCTION_TAGS.initialize,
    );
    assert.deepEqual(
      new Uint8Array(instruction.data.subarray(8 + 64, 8 + 96)),
      credential.toBytes(),
    );
    assert.deepEqual(new Uint8Array(instruction.data.subarray(136, 140)), u32le(60));
    assert.deepEqual(new Uint8Array(instruction.data.subarray(140, 144)), u32le(1800));
    // The signer pays for the config account, so it must be writable.
    const signer = instruction.keys.find((key) => key.isSigner);
    assert.ok(signer?.isWritable);
  });

  it("builds verify_and_attest with the proof, nullifier, dApp and issue time", () => {
    const wallet = PublicKey.unique();
    const credential = PublicKey.unique();
    const schema = PublicKey.unique();
    const dappId = PublicKey.unique();

    const instruction = verifyAndAttestInstruction({
      wallet,
      proof: SAMPLE_PROOF,
      nullifier: "9",
      sasCredential: credential,
      sasSchema: schema,
      dappId,
      issuedAt: 1_800_000_000,
    });

    // tag, proof, nullifier, dApp id, issue time. There is no expiry field:
    // the program decides how long an attestation lasts.
    assert.equal(instruction.data.length, 8 + 256 + 32 + 32 + 8);
    const data = new Uint8Array(instruction.data);
    assert.deepEqual(data.subarray(0, 8), INSTRUCTION_TAGS.verifyAndAttest);
    assert.equal(fromBytes32(data.subarray(264, 296)), 9n);
    assert.deepEqual(data.subarray(296, 328), dappId.toBytes());
    assert.deepEqual(data.subarray(328), i64le(1_800_000_000));

    // The wallet is the only signer, and the SAS program is passed through.
    const signers = instruction.keys.filter((key) => key.isSigner);
    assert.equal(signers.length, 1);
    assert.equal(signers[0]!.pubkey.toBase58(), wallet.toBase58());
    assert.ok(instruction.keys.some((key) => key.pubkey.equals(SAS_PROGRAM_ID)));
  });

  it("refuses an issue time that is not a positive Unix time", () => {
    assert.throws(
      () =>
        verifyAndAttestInstruction({
          wallet: PublicKey.unique(),
          proof: SAMPLE_PROOF,
          nullifier: "1",
          sasCredential: PublicKey.unique(),
          sasSchema: PublicKey.unique(),
          issuedAt: 0,
        }),
      (error: unknown) => error instanceof AltheaError && error.code === "invalid_input",
    );
  });

  it("builds the SAS schema with Althea's layout and field names", () => {
    const instruction = createSchemaInstruction({
      payer: PublicKey.unique(),
      authority: PublicKey.unique(),
      credential: PublicKey.unique(),
    });
    const data = new Uint8Array(instruction.data);

    assert.equal(data[0], 1); // create_schema
    // The layout bytes U8, VecU8, I64 must appear in that order.
    assert.ok(Buffer.from(data).includes(Buffer.from([0, 13, 8])));
    assert.ok(Buffer.from(data).includes(Buffer.from("issued_at", "utf8")));
  });
});
