/**
 * Circuit tests. Run `npm run setup` first, then `npm test`.
 *
 * Each test builds a credential the way the backend does, then checks that
 * the circuit accepts what it should and refuses everything else.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { buildEddsa, buildPoseidon } from "circomlibjs";
import * as snarkjs from "snarkjs";

const WASM = new URL("../build/althea_js/althea.wasm", import.meta.url).pathname;
const ZKEY = new URL("../build/althea.zkey", import.meta.url).pathname;
const VKEY = JSON.parse(readFileSync(new URL("../build/verification_key.json", import.meta.url)));

// Must match the circuit and backend/src/constants.ts.
const DOMAIN_CREDENTIAL = 1095517251n;
const DOMAIN_NULLIFIER = 1095517262n;

const ISSUER_KEY = Buffer.alloc(32, 7);
const WALLET_A = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1));
const ISSUED_AT = 1_800_000_000n;
const WALLET_B = Buffer.alloc(32, 0xff);

let eddsa, poseidon;
const hash = (inputs) => poseidon.F.toObject(poseidon(inputs));

/** Splits a 32-byte wallet address into the two 16-byte integers the circuit takes. */
function walletLimbs(wallet) {
  return {
    walletHi: BigInt("0x" + wallet.subarray(0, 16).toString("hex")).toString(),
    walletLo: BigInt("0x" + wallet.subarray(16, 32).toString("hex")).toString(),
  };
}

/** Builds full circuit input for a credential signed by `key`. */
function makeInput({ idHash = 123456789n, idType = 1n, age = 30n, issuedAt = ISSUED_AT, key = ISSUER_KEY, wallet = WALLET_A } = {}) {
  const message = hash([DOMAIN_CREDENTIAL, idHash, idType, age, issuedAt]);
  const signature = eddsa.signPoseidon(key, eddsa.F.e(message));
  const [ax, ay] = eddsa.prv2pub(key);
  return {
    idHash: idHash.toString(),
    idType: idType.toString(),
    age: age.toString(),
    sigR8x: eddsa.F.toObject(signature.R8[0]).toString(),
    sigR8y: eddsa.F.toObject(signature.R8[1]).toString(),
    sigS: signature.S.toString(),
    issuerAx: eddsa.F.toObject(ax).toString(),
    issuerAy: eddsa.F.toObject(ay).toString(),
    ...walletLimbs(wallet),
    issuedAt: issuedAt.toString(),
  };
}

const prove = (input) => snarkjs.groth16.fullProve(input, WASM, ZKEY);

before(async () => {
  eddsa = await buildEddsa();
  poseidon = await buildPoseidon();
});

// snarkjs keeps worker threads alive; without this the test run never exits.
after(async () => {
  await globalThis.curve_bn128?.terminate();
});

describe("a valid credential", () => {
  it("produces a proof that verifies, with public signals in the documented order", async () => {
    const input = makeInput();
    const { proof, publicSignals } = await prove(input);

    assert.equal(await snarkjs.groth16.verify(VKEY, publicSignals, proof), true);
    assert.deepEqual(publicSignals, [
      hash([DOMAIN_NULLIFIER, 123456789n]).toString(), // [0] nullifier
      input.issuerAx, //                                   [1]
      input.issuerAy, //                                   [2]
      input.walletHi, //                                   [3]
      input.walletLo, //                                   [4]
      input.issuedAt, //                                   [5]
    ]);
  });

  it("accepts BVN credentials and the minimum age of 18", async () => {
    const { proof, publicSignals } = await prove(makeInput({ idType: 2n, age: 18n }));
    assert.equal(await snarkjs.groth16.verify(VKEY, publicSignals, proof), true);
  });

  it("gives one identity one nullifier, whatever the wallet or age", async () => {
    const first = await prove(makeInput({ wallet: WALLET_A, age: 30n }));
    const second = await prove(makeInput({ wallet: WALLET_B, age: 31n }));
    assert.equal(first.publicSignals[0], second.publicSignals[0]);

    const otherPerson = await prove(makeInput({ idHash: 987654321n }));
    assert.notEqual(first.publicSignals[0], otherPerson.publicSignals[0]);
  });
});

describe("a proof cannot be moved or altered", () => {
  it("fails verification if any public signal is changed", async () => {
    const { proof, publicSignals } = await prove(makeInput({ wallet: WALLET_A }));
    const other = walletLimbs(WALLET_B);

    // Someone else's wallet.
    const stolen = [...publicSignals];
    stolen[3] = other.walletHi;
    stolen[4] = other.walletLo;
    assert.equal(await snarkjs.groth16.verify(VKEY, stolen, proof), false);

    // Any single signal off by one.
    for (let i = 0; i < publicSignals.length; i++) {
      const tampered = [...publicSignals];
      tampered[i] = (BigInt(tampered[i]) + 1n).toString();
      assert.equal(await snarkjs.groth16.verify(VKEY, tampered, proof), false, `signal ${i}`);
    }
  });
});

describe("the issue time", () => {
  it("is exposed as public signal 5 and differs between credentials", async () => {
    const older = await prove(makeInput({ issuedAt: 1_800_000_000n }));
    const newer = await prove(makeInput({ issuedAt: 1_800_000_600n }));

    assert.equal(older.publicSignals[5], "1800000000");
    assert.equal(newer.publicSignals[5], "1800000600");
    // Same person, same nullifier: a re-check must not create a second identity.
    assert.equal(older.publicSignals[0], newer.publicSignals[0]);
  });
});

describe("the circuit refuses to prove", () => {
  it("anyone under 18", async () => {
    await assert.rejects(prove(makeInput({ age: 17n })));
    await assert.rejects(prove(makeInput({ age: 0n })));
  });

  it("an age that does not fit in 8 bits", async () => {
    // 256 + 30 would look like 30 to a careless comparator.
    await assert.rejects(prove(makeInput({ age: 286n })));
  });

  it("an unknown id type", async () => {
    await assert.rejects(prove(makeInput({ idType: 0n })));
    await assert.rejects(prove(makeInput({ idType: 3n })));
  });

  it("a credential whose signed values were changed afterwards", async () => {
    const input = makeInput({ age: 30n });
    await assert.rejects(prove({ ...input, age: "31" }));
    await assert.rejects(prove({ ...input, idType: "2" }));
    await assert.rejects(prove({ ...input, idHash: "123456780" }));
  });

  it("a credential whose issue time was changed to look newer", async () => {
    // The issue time is what makes the program demand a fresh identity check,
    // so a holder must not be able to move it forward on an old credential.
    const input = makeInput({ issuedAt: 1_800_000_000n });
    await assert.rejects(prove({ ...input, issuedAt: "1800086400" }));
    await assert.rejects(prove({ ...input, issuedAt: "0" }));
  });

  it("a credential presented under a different issuer key", async () => {
    const real = makeInput();
    const impostor = makeInput({ key: Buffer.alloc(32, 8) });
    // Signature from the impostor, public key of the real issuer.
    await assert.rejects(prove({ ...impostor, issuerAx: real.issuerAx, issuerAy: real.issuerAy }));
  });
});
