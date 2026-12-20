/**
 * The protocol end to end, against the real compiled programs.
 *
 * Each test issues a credential with the backend's own issuer, proves it
 * with the real circuit, and sends the result to the real Althea binary,
 * which calls the real Solana Attestation Service. So these tests cover
 * the three places a mistake would otherwise only appear on devnet: the
 * on-chain Groth16 check, the program addresses, and the hand-built SAS
 * instruction bytes.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  decodeAltheaSasData,
  decodeAttestationRecord,
  decodeNullifierRecord,
  decodeProgramConfig,
  decodeSasAttestation,
  decodeSasCredential,
  decodeSasSchema,
} from "../src/accounts.js";
import { SAS_SCHEMA_FIELDS, SAS_SCHEMA_LAYOUT } from "../src/constants.js";
import { fromBytes32, toBytes32 } from "../src/encoding.js";
import {
  reinstateAttestationInstruction,
  revokeAttestationInstruction,
  setIssuerKeyInstruction,
  setPolicyInstruction,
  verifyAndAttestInstruction,
  verifyAndAttestInstructionFromProof,
} from "../src/instructions.js";
import {
  attestationAddress,
  configAddress,
  nullifierAddress,
  sasAttestationAddress,
} from "../src/pdas.js";
import { generateProof, nullifierOf, terminateProver } from "../src/prove.js";
import type { Credential, DappId, IdentityProof } from "../src/types.js";
import {
  accountData,
  advanceClock,
  ALTHEA_PROGRAM_ID,
  deploy,
  errorCode,
  failed,
  POLICY,
  send,
  sendVerification,
  type Deployment,
} from "./harness.js";

/** Anchor numbers custom errors from 6000, in declaration order. */
const ERROR = {
  invalidProof: 6000,
  identityBoundToAnotherWallet: 6001,
  attestationRevoked: 6002,
  attestationNotRevoked: 6003,
  unauthorized: 6004,
  validityTooLong: 6006,
  credentialTooOld: 6008,
  credentialFromFuture: 6009,
  invalidPolicy: 6010,
} as const;

const DAY = 24 * 60 * 60;

let deployment: Deployment;

/** The cluster clock in Unix seconds, which is what the program compares against. */
function clusterSeconds(): number {
  return Number(deployment.svm.getClock().unixTimestamp);
}

/**
 * Issues a credential the way the backend does after a provider check, dated
 * `issuedAt` (default: right now on the cluster's clock).
 */
function credentialFor(
  idNumber: string,
  age = 24,
  issuedAt: number = clusterSeconds(),
): Credential {
  return deployment.issuer.issue("NIN", idNumber, age, issuedAt) as Credential;
}

/** Sends a verification for one wallet and returns the result. */
function verify(wallet: Keypair, proof: IdentityProof, options: { dappId?: DappId } = {}) {
  return sendVerification(
    deployment.svm,
    verifyAndAttestInstructionFromProof(proof, {
      wallet: wallet.publicKey,
      sasCredential: deployment.sasCredential,
      sasSchema: deployment.sasSchema,
      dappId: options.dappId,
      programId: ALTHEA_PROGRAM_ID,
    }),
    wallet,
  );
}

/** The Althea attestation record for a wallet and dApp, decoded. */
function readRecord(wallet: PublicKey, dappId?: DappId) {
  const data = accountData(
    deployment.svm,
    attestationAddress(wallet, dappId, ALTHEA_PROGRAM_ID),
  );
  return data === null ? null : decodeAttestationRecord(data);
}

/** The mirrored SAS attestation for a wallet and dApp, decoded. */
function readSasAttestation(wallet: PublicKey, dappId?: DappId) {
  const nonce = attestationAddress(wallet, dappId, ALTHEA_PROGRAM_ID);
  const data = accountData(
    deployment.svm,
    sasAttestationAddress(deployment.sasCredential, deployment.sasSchema, nonce),
  );
  return data === null ? null : decodeSasAttestation(data);
}

/** The rule a dApp applies when reading a record. */
function isValid(record: ReturnType<typeof decodeAttestationRecord>, now: Date): boolean {
  return (
    record.issueCount > 0 &&
    !record.revoked &&
    (record.expiresAt === null || record.expiresAt.getTime() > now.getTime())
  );
}

/** The cluster clock, which these tests move around. */
function clusterNow(): Date {
  return new Date(Number(deployment.svm.getClock().unixTimestamp) * 1000);
}

before(async () => {
  deployment = await deploy();
});

// Proving starts worker threads; without this the test process never exits.
after(async () => {
  await terminateProver();
});

describe("deployment", () => {
  it("stores the issuer key and SAS accounts the program was given", () => {
    const config = decodeProgramConfig(
      accountData(deployment.svm, configAddress(ALTHEA_PROGRAM_ID))!,
    );

    assert.equal(config.authority.toBase58(), deployment.admin.publicKey.toBase58());
    assert.equal(fromBytes32(config.issuerAx).toString(), deployment.issuer.publicKey.Ax);
    assert.equal(fromBytes32(config.issuerAy).toString(), deployment.issuer.publicKey.Ay);
    assert.equal(config.sasCredential.toBase58(), deployment.sasCredential.toBase58());
    assert.equal(config.sasSchema.toBase58(), deployment.sasSchema.toBase58());
  });

  it("stores the re-check policy it was given", () => {
    const config = decodeProgramConfig(
      accountData(deployment.svm, configAddress(ALTHEA_PROGRAM_ID))!,
    );
    assert.equal(config.validityDays, POLICY.validityDays);
    assert.equal(config.credentialMaxAgeSecs, POLICY.credentialMaxAgeSecs);
  });

  it("lists the program's own address as an authorized SAS signer", () => {
    const credential = decodeSasCredential(
      accountData(deployment.svm, deployment.sasCredential)!,
    );
    assert.ok(
      credential.authorizedSigners.some((signer) => signer.equals(deployment.sasAuthority)),
      "the program cannot attest unless its address is authorized",
    );
  });

  it("creates a schema shaped exactly as the program writes it", () => {
    const schema = decodeSasSchema(accountData(deployment.svm, deployment.sasSchema)!);
    assert.deepEqual(schema.layout, SAS_SCHEMA_LAYOUT);
    assert.deepEqual(schema.fieldNames, SAS_SCHEMA_FIELDS);
    assert.equal(schema.isPaused, false);
  });
});

describe("verifying an identity", () => {
  let wallet: Keypair;
  let proof: IdentityProof;

  before(async () => {
    wallet = deployment.wallet();
    proof = await generateProof(credentialFor("11111111111"), wallet.publicKey, deployment.artifacts);
  });

  it("reveals nothing but the nullifier", () => {
    // Six public signals: the nullifier, the issuer key, the wallet and the
    // time the identity was checked. Nothing else.
    assert.equal(proof.publicSignals.length, 6);
    assert.equal(proof.publicSignals[1], deployment.issuer.publicKey.Ax);
    assert.equal(proof.publicSignals[2], deployment.issuer.publicKey.Ay);

    // Nothing in the proof is the identity number or the age.
    const signals = proof.publicSignals.join(",");
    assert.ok(!signals.includes("11111111111"));
    assert.ok(!signals.split(",").includes("24"));
  });

  it("accepts the proof and records the attestation", () => {
    const result = verify(wallet, proof);
    assert.ok(!failed(result), "a valid proof should be accepted");

    const record = readRecord(wallet.publicKey)!;
    assert.equal(record.wallet.toBase58(), wallet.publicKey.toBase58());
    assert.equal(record.issueCount, 1);
    assert.equal(record.revoked, false);
    assert.ok(isValid(record, clusterNow()));
  });

  it("always expires, at the protocol's lifetime, never one the user picks", () => {
    const record = readRecord(wallet.publicKey)!;
    assert.ok(record.expiresAt !== null, "an attestation must never be permanent");
    assert.equal(
      record.expiresAt!.getTime() / 1000,
      clusterSeconds() + POLICY.validityDays * DAY,
    );
    // The date recorded is when the person was checked, not when they paid.
    assert.equal(record.issuedAt.getTime() / 1000, Number(proof.publicSignals[5]));
  });

  it("fits in a sensible compute budget", () => {
    const other = deployment.wallet();
    // A separate wallet and identity, so this is a first verification too.
    return generateProof(credentialFor("11111111112"), other.publicKey, deployment.artifacts)
      .then((otherProof) => verify(other, otherProof))
      .then((result) => {
        assert.ok(!failed(result));
        const used = Number(result.computeUnitsConsumed());
        // Proof verification plus one SAS call. Measured at ~131,000.
        assert.ok(used < 200_000, `used ${used} compute units`);
      });
  });

  it("ties the identity to this wallet", () => {
    const record = decodeNullifierRecord(
      accountData(
        deployment.svm,
        nullifierAddress(toBytes32(nullifierOf(proof)), ALTHEA_PROGRAM_ID),
      )!,
    );
    assert.equal(record.wallet.toBase58(), wallet.publicKey.toBase58());
  });

  it("mirrors the result into the attestation service", () => {
    const attestation = readSasAttestation(wallet.publicKey)!;

    assert.equal(attestation.credential.toBase58(), deployment.sasCredential.toBase58());
    assert.equal(attestation.schema.toBase58(), deployment.sasSchema.toBase58());
    // Signed by the program itself, not by any person.
    assert.equal(attestation.signer.toBase58(), deployment.sasAuthority.toBase58());

    const fields = decodeAltheaSasData(attestation.data);
    assert.equal(fields.version, 1);
    assert.deepEqual(fields.dappId, new Uint8Array(32));
  });

  it("refuses the same proof from another wallet", () => {
    const thief = deployment.wallet();
    const result = verify(thief, proof);

    assert.ok(failed(result), "a proof must not work for a wallet it was not made for");
    assert.equal(errorCode(result), ERROR.invalidProof);
  });

  it("refuses the same identity from another wallet, even with a fresh proof", async () => {
    const second = deployment.wallet();
    const freshProof = await generateProof(
      credentialFor("11111111111"),
      second.publicKey,
      deployment.artifacts,
    );

    const result = verify(second, freshProof);
    assert.ok(failed(result), "one identity must not verify two wallets");
    assert.equal(errorCode(result), ERROR.identityBoundToAnotherWallet);
  });

});

describe("a credential must be fresh", () => {
  it("is refused when the identity check is older than the limit", async () => {
    const wallet = deployment.wallet();
    const stale = credentialFor("66666666661", 30, clusterSeconds() - POLICY.credentialMaxAgeSecs - 60);
    const proof = await generateProof(stale, wallet.publicKey, deployment.artifacts);

    const result = verify(wallet, proof);
    assert.ok(failed(result), "an old identity check must not create an attestation");
    assert.equal(errorCode(result), ERROR.credentialTooOld);
    assert.equal(readRecord(wallet.publicKey), null);
  });

  it("is accepted right up to the limit", async () => {
    const wallet = deployment.wallet();
    const edge = credentialFor("66666666662", 30, clusterSeconds() - POLICY.credentialMaxAgeSecs);
    const proof = await generateProof(edge, wallet.publicKey, deployment.artifacts);
    assert.ok(!failed(verify(wallet, proof)));
  });

  it("is refused when dated in the future", async () => {
    // Otherwise a backend with a fast clock could mint credentials that stay
    // fresh for longer than the policy intends.
    const wallet = deployment.wallet();
    const early = credentialFor("66666666663", 30, clusterSeconds() + 3600);
    const proof = await generateProof(early, wallet.publicKey, deployment.artifacts);

    const result = verify(wallet, proof);
    assert.ok(failed(result));
    assert.equal(errorCode(result), ERROR.credentialFromFuture);
  });

  it("cannot be made to look newer by changing the date sent with it", async () => {
    // The issue time is signed by the issuer. Claiming a later one when
    // submitting must break the proof, not slip an old credential through.
    const wallet = deployment.wallet();
    const old = credentialFor("66666666664", 30, clusterSeconds() - 3600);
    const proof = await generateProof(old, wallet.publicKey, deployment.artifacts);

    const forged = verifyAndAttestInstruction({
      wallet: wallet.publicKey,
      proof: proof.proof,
      nullifier: proof.publicSignals[0]!,
      issuedAt: clusterSeconds(), // pretend it was issued just now
      sasCredential: deployment.sasCredential,
      sasSchema: deployment.sasSchema,
      programId: ALTHEA_PROGRAM_ID,
    });
    const result = sendVerification(deployment.svm, forged, wallet);

    assert.ok(failed(result), "a backdated-looking credential must not verify");
    assert.equal(errorCode(result), ERROR.invalidProof);
  });
});

describe("the re-check policy", () => {
  it("lets only the authority change it", () => {
    const stranger = deployment.wallet();
    const result = send(
      deployment.svm,
      [
        setPolicyInstruction({
          authority: stranger.publicKey,
          validityDays: 3650,
          credentialMaxAgeSecs: 86_400,
          programId: ALTHEA_PROGRAM_ID,
        }),
      ],
      [stranger],
    );
    assert.ok(failed(result));
    assert.equal(errorCode(result), ERROR.unauthorized);
  });

  it("refuses values outside the supported ranges", () => {
    const attempt = (validityDays: number, credentialMaxAgeSecs: number) =>
      send(
        deployment.svm,
        [
          setPolicyInstruction({
            authority: deployment.admin.publicKey,
            validityDays,
            credentialMaxAgeSecs,
            programId: ALTHEA_PROGRAM_ID,
          }),
        ],
        [deployment.admin],
      );

    // No permanent attestations, and no multi-year ones.
    const never = attempt(0, 1800);
    assert.ok(failed(never));
    assert.equal(errorCode(never), ERROR.validityTooLong);
    const decade = attempt(3650, 1800);
    assert.ok(failed(decade));
    assert.equal(errorCode(decade), ERROR.validityTooLong);

    // A credential must be usable for at least a minute, and no more than a day.
    const tooTight = attempt(60, 10);
    assert.ok(failed(tooTight));
    assert.equal(errorCode(tooTight), ERROR.invalidPolicy);
    const tooLoose = attempt(60, 7 * DAY);
    assert.ok(failed(tooLoose));
    assert.equal(errorCode(tooLoose), ERROR.invalidPolicy);
  });

  it("applies a new lifetime to attestations issued afterwards", async () => {
    const wallet = deployment.wallet();
    const first = await generateProof(
      credentialFor("77777777771"),
      wallet.publicKey,
      deployment.artifacts,
    );
    assert.ok(!failed(verify(wallet, first, { dappId: new PublicKey(Buffer.alloc(32, 1)) })));

    const tighten = send(
      deployment.svm,
      [
        setPolicyInstruction({
          authority: deployment.admin.publicKey,
          validityDays: 30,
          credentialMaxAgeSecs: POLICY.credentialMaxAgeSecs,
          programId: ALTHEA_PROGRAM_ID,
        }),
      ],
      [deployment.admin],
    );
    assert.ok(!failed(tighten));

    const second = await generateProof(
      credentialFor("77777777771"),
      wallet.publicKey,
      deployment.artifacts,
    );
    assert.ok(!failed(verify(wallet, second, { dappId: new PublicKey(Buffer.alloc(32, 2)) })));

    const old = readRecord(wallet.publicKey, new PublicKey(Buffer.alloc(32, 1)))!;
    const fresh = readRecord(wallet.publicKey, new PublicKey(Buffer.alloc(32, 2)))!;
    // Existing attestations keep the expiry they were given.
    assert.equal(old.expiresAt!.getTime() / 1000 - Number(old.issuedAt.getTime() / 1000), 60 * DAY);
    assert.equal(fresh.expiresAt!.getTime() / 1000 - Number(fresh.issuedAt.getTime() / 1000), 30 * DAY);

    // Put the policy back for the tests that follow.
    assert.ok(
      !failed(
        send(
          deployment.svm,
          [
            setPolicyInstruction({
              authority: deployment.admin.publicKey,
              ...POLICY,
              programId: ALTHEA_PROGRAM_ID,
            }),
          ],
          [deployment.admin],
        ),
      ),
    );
  });
});

describe("one wallet across several dApps", () => {
  let wallet: Keypair;
  let proof: IdentityProof;
  const dappId = PublicKey.unique();

  before(async () => {
    wallet = deployment.wallet();
    proof = await generateProof(credentialFor("22222222222"), wallet.publicKey, deployment.artifacts);
    assert.ok(!failed(verify(wallet, proof)));
  });

  it("keeps a separate attestation per dApp", () => {
    const result = verify(wallet, proof, { dappId });
    assert.ok(!failed(result));

    const perDapp = readRecord(wallet.publicKey, dappId)!;
    assert.equal(perDapp.issueCount, 1);
    assert.deepEqual(perDapp.dappId, dappId.toBytes());

    // The general-purpose attestation is untouched and still valid.
    const global = readRecord(wallet.publicKey)!;
    assert.equal(global.issueCount, 1);
    assert.deepEqual(global.dappId, new Uint8Array(32));
    assert.ok(isValid(global, clusterNow()));
  });

  it("records which dApp each SAS attestation is for", () => {
    const fields = decodeAltheaSasData(readSasAttestation(wallet.publicKey, dappId)!.data);
    assert.deepEqual(fields.dappId, dappId.toBytes());
  });

  it("renews rather than duplicating when the same wallet verifies again", () => {
    advanceClock(deployment.svm, 60);
    const result = verify(wallet, proof, { dappId });
    assert.ok(!failed(result), "a wallet may renew while its credential is still fresh");

    const record = readRecord(wallet.publicKey, dappId)!;
    assert.equal(record.issueCount, 2);
    assert.ok(isValid(record, clusterNow()));

    // The SAS attestation is closed and written again, so it stays in step.
    const fields = decodeAltheaSasData(readSasAttestation(wallet.publicKey, dappId)!.data);
    assert.equal(fields.issuedAt.getTime(), record.issuedAt.getTime());
  });

  it("stops counting as verified once it expires", () => {
    assert.ok(isValid(readRecord(wallet.publicKey, dappId)!, clusterNow()));

    advanceClock(deployment.svm, (POLICY.validityDays + 1) * DAY);

    assert.equal(isValid(readRecord(wallet.publicKey, dappId)!, clusterNow()), false);
  });

  it("cannot be renewed with the old identity check", () => {
    // The point of expiry: the person must be checked with the provider again.
    // The proof from two months ago is still mathematically valid, but the
    // program no longer accepts the credential behind it.
    const result = verify(wallet, proof, { dappId });
    assert.ok(failed(result), "an expired attestation must not renew without a new check");
    assert.equal(errorCode(result), ERROR.credentialTooOld);
    assert.equal(isValid(readRecord(wallet.publicKey, dappId)!, clusterNow()), false);
  });

  it("renews after a fresh identity check, as the same person", async () => {
    // A new credential, as the backend issues after asking the provider again.
    const recheck = credentialFor("22222222222");
    const freshProof = await generateProof(recheck, wallet.publicKey, deployment.artifacts);

    // Same person: re-checking must never look like a second identity.
    assert.equal(nullifierOf(freshProof), nullifierOf(proof));

    assert.ok(!failed(verify(wallet, freshProof, { dappId })));
    const record = readRecord(wallet.publicKey, dappId)!;
    assert.equal(record.issueCount, 3);
    assert.ok(isValid(record, clusterNow()));
    assert.equal(record.issuedAt.getTime() / 1000, clusterSeconds());
  });

  it("is not renewed by a provider that no longer confirms the person", async () => {
    // If Dojah stops confirming someone, the backend issues no credential and
    // the wallet has nothing fresh to prove with. Time alone ends the
    // attestation, with nothing for the program to do.
    advanceClock(deployment.svm, (POLICY.validityDays + 1) * DAY);

    assert.equal(isValid(readRecord(wallet.publicKey, dappId)!, clusterNow()), false);
    const result = verify(wallet, proof, { dappId }); // only the stale proof remains
    assert.ok(failed(result));
    assert.equal(errorCode(result), ERROR.credentialTooOld);
  });
});

describe("revoking an attestation", () => {
  let wallet: Keypair;
  let proof: IdentityProof;

  before(async () => {
    wallet = deployment.wallet();
    proof = await generateProof(credentialFor("33333333333"), wallet.publicKey, deployment.artifacts);
    assert.ok(!failed(verify(wallet, proof)));
  });

  const revocation = (authority: Keypair) =>
    send(
      deployment.svm,
      [
        revokeAttestationInstruction({
          authority: authority.publicKey,
          wallet: wallet.publicKey,
          sasCredential: deployment.sasCredential,
          sasSchema: deployment.sasSchema,
          programId: ALTHEA_PROGRAM_ID,
        }),
      ],
      [authority],
    );

  it("lets nobody but the authority revoke", () => {
    const stranger = deployment.wallet();
    const result = revocation(stranger);
    assert.ok(failed(result));
    assert.equal(errorCode(result), ERROR.unauthorized);
    assert.equal(readRecord(wallet.publicKey)!.revoked, false);
  });

  it("marks the record revoked and closes the SAS attestation", () => {
    assert.ok(readSasAttestation(wallet.publicKey) !== null);

    const result = revocation(deployment.admin);
    assert.ok(!failed(result), "the authority should be able to revoke");

    const record = readRecord(wallet.publicKey)!;
    assert.equal(record.revoked, true);
    assert.equal(isValid(record, clusterNow()), false);
    assert.equal(readSasAttestation(wallet.publicKey), null, "SAS must not still vouch for it");
  });

  it("will not let a revoked wallet simply verify again", () => {
    const result = verify(wallet, proof);
    assert.ok(failed(result));
    assert.equal(errorCode(result), ERROR.attestationRevoked);
  });

  it("reinstates as expired, so a fresh proof is needed", () => {
    const reinstate = (authority: Keypair) =>
      send(
        deployment.svm,
        [
          reinstateAttestationInstruction({
            authority: authority.publicKey,
            wallet: wallet.publicKey,
            sasCredential: deployment.sasCredential,
            sasSchema: deployment.sasSchema,
            programId: ALTHEA_PROGRAM_ID,
          }),
        ],
        [authority],
      );

    assert.ok(!failed(reinstate(deployment.admin)));

    const record = readRecord(wallet.publicKey)!;
    assert.equal(record.revoked, false);
    assert.equal(isValid(record, clusterNow()), false, "reinstated means allowed, not verified");

    // Reinstating twice is refused, so the state cannot be confused.
    const second = reinstate(deployment.admin);
    assert.ok(failed(second));
    assert.equal(errorCode(second), ERROR.attestationNotRevoked);

    // A new proof brings it back, and SAS vouches for it again.
    advanceClock(deployment.svm, 60);
    assert.ok(!failed(verify(wallet, proof)));
    assert.ok(isValid(readRecord(wallet.publicKey)!, clusterNow()));
    assert.ok(readSasAttestation(wallet.publicKey) !== null);
  });
});

describe("rotating the issuer key", () => {
  it("makes credentials from the old issuer stop verifying", async () => {
    const wallet = deployment.wallet();
    const proof = await generateProof(
      credentialFor("44444444444"),
      wallet.publicKey,
      deployment.artifacts,
    );

    // A different key: the x coordinate of a point nobody signs with.
    const rotated = send(
      deployment.svm,
      [
        setIssuerKeyInstruction({
          authority: deployment.admin.publicKey,
          issuerAx: "12345",
          issuerAy: "67890",
          programId: ALTHEA_PROGRAM_ID,
        }),
      ],
      [deployment.admin],
    );
    assert.ok(!failed(rotated));

    const result = verify(wallet, proof);
    assert.ok(failed(result), "a proof for the old issuer must not verify");
    assert.equal(errorCode(result), ERROR.invalidProof);

    // Put the real key back and the same proof works again.
    assert.ok(
      !failed(
        send(
          deployment.svm,
          [
            setIssuerKeyInstruction({
              authority: deployment.admin.publicKey,
              issuerAx: deployment.issuer.publicKey.Ax,
              issuerAy: deployment.issuer.publicKey.Ay,
              programId: ALTHEA_PROGRAM_ID,
            }),
          ],
          [deployment.admin],
        ),
      ),
    );
    assert.ok(!failed(verify(wallet, proof)));
  });
});
