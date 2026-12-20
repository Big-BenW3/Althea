/**
 * Proof generation. This is the part that keeps Althea private: it runs on
 * the user's own device, takes the credential as a private input, and
 * produces a proof that reveals nothing but the nullifier.
 */

import type { PublicKey } from "@solana/web3.js";
import { groth16 } from "snarkjs";
import { walletLimbs } from "./encoding.js";
import { AltheaError } from "./errors.js";
import type { CircuitArtifacts, Credential, IdentityProof } from "./types.js";

/** The names here must match the signal names in circuits/althea.circom. */
export interface CircuitInput {
  idHash: string;
  idType: string;
  age: string;
  sigR8x: string;
  sigR8y: string;
  sigS: string;
  issuerAx: string;
  issuerAy: string;
  walletHi: string;
  walletLo: string;
  issuedAt: string;
}

/**
 * Turns a credential and a wallet into the circuit's inputs.
 *
 * The wallet is part of the proof, not of the credential: the same
 * credential proves to different wallets only by making a new proof, and a
 * proof made for one wallet is worthless to another.
 */
export function buildCircuitInput(credential: Credential, wallet: PublicKey): CircuitInput {
  const { hi, lo } = walletLimbs(wallet);
  return {
    idHash: credential.idHash,
    idType: String(credential.idType),
    age: String(credential.age),
    sigR8x: credential.signature.R8x,
    sigR8y: credential.signature.R8y,
    sigS: credential.signature.S,
    issuerAx: credential.issuer.Ax,
    issuerAy: credential.issuer.Ay,
    walletHi: hi.toString(),
    walletLo: lo.toString(),
    issuedAt: String(credential.issuedAt),
  };
}

/**
 * Makes a proof that this wallet holds a credential signed by the issuer
 * for someone aged 18 or over.
 *
 * Expect a few seconds of work and a couple of hundred megabytes of memory
 * on a phone; the circuit is around 9,400 constraints. The proof is
 * verified locally before being returned, so a broken artifact or a
 * malformed credential is caught here rather than on-chain.
 */
export async function generateProof(
  credential: Credential,
  wallet: PublicKey,
  artifacts: CircuitArtifacts,
): Promise<IdentityProof> {
  const input = buildCircuitInput(credential, wallet);

  let result: { proof: IdentityProof["proof"]; publicSignals: string[] };
  try {
    result = await groth16.fullProve(input, artifacts.wasm, artifacts.zkey);
  } catch (error) {
    // The witness generator throws when a constraint cannot be satisfied,
    // which in practice means the credential is not valid for this circuit.
    throw new AltheaError(
      "proof_failed",
      "Could not build a proof from this credential. It may be expired or from another issuer.",
      error,
    );
  }

  const identityProof: IdentityProof = {
    proof: result.proof,
    publicSignals: result.publicSignals,
  };

  if (!(await verifyProofLocally(identityProof, artifacts))) {
    throw new AltheaError(
      "proof_failed",
      "The proof did not verify locally, so the circuit files may not match.",
    );
  }

  assertProofMatchesWallet(identityProof, wallet);
  return identityProof;
}

/**
 * Checks a proof against the verification key, exactly as the program does
 * on-chain. A dApp backend can call this to check a proof it was handed.
 */
export function verifyProofLocally(
  identityProof: IdentityProof,
  artifacts: CircuitArtifacts,
): Promise<boolean> {
  return groth16.verify(
    artifacts.verificationKey,
    identityProof.publicSignals,
    identityProof.proof,
  );
}

/**
 * Shuts down the worker threads snarkjs starts for curve arithmetic.
 *
 * Proving leaves a thread pool running, which keeps a Node process alive
 * after its work is done. Long-lived processes can ignore this; scripts and
 * tests should call it before they finish. In a browser there is nothing to
 * shut down and this does nothing.
 */
export async function terminateProver(): Promise<void> {
  const curve = (globalThis as { curve_bn128?: { terminate?: () => Promise<void> } })
    .curve_bn128;
  await curve?.terminate?.();
}

/** The nullifier: public signal 0, the only identity-derived value exposed. */
export function nullifierOf(identityProof: IdentityProof): string {
  const nullifier = identityProof.publicSignals[0];
  if (nullifier === undefined) {
    throw new AltheaError("proof_failed", "The proof has no public signals.");
  }
  return nullifier;
}

/**
 * Confirms the proof's wallet signals are this wallet's. The program checks
 * the same thing on-chain; failing early saves a transaction fee.
 */
export function assertProofMatchesWallet(
  identityProof: IdentityProof,
  wallet: PublicKey,
): void {
  const { hi, lo } = walletLimbs(wallet);
  const [, , , walletHi, walletLo] = identityProof.publicSignals;
  if (walletHi !== hi.toString() || walletLo !== lo.toString()) {
    throw new AltheaError(
      "wallet_mismatch",
      "This proof was made for a different wallet. Make a new proof for this one.",
    );
  }
}

/**
 * Confirms the credential is recent enough for the program to accept.
 *
 * The program refuses a credential older than its `credentialMaxAgeSecs`, and
 * makes the person get a new one from the backend, which checks them with the
 * identity provider again. Checking here means that happens before a proof is
 * generated and a fee is paid, with a message that says what to do.
 *
 * `now` is in Unix seconds and defaults to the device clock. The program uses
 * the cluster clock, so a small margin is left for drift.
 */
export function assertCredentialFresh(
  issuedAt: number,
  maxAgeSecs: number,
  now: number = Math.floor(Date.now() / 1000),
): void {
  const margin = 30;
  if (now - issuedAt > maxAgeSecs - margin) {
    throw new AltheaError(
      "credential_too_old",
      "Your identity check has expired. Verify your identity again to continue.",
    );
  }
}

/** Confirms the proof was made against the issuer key the program trusts. */
export function assertProofMatchesIssuer(
  identityProof: IdentityProof,
  issuerAx: bigint,
  issuerAy: bigint,
): void {
  const [, ax, ay] = identityProof.publicSignals;
  if (ax !== issuerAx.toString() || ay !== issuerAy.toString()) {
    throw new AltheaError(
      "issuer_mismatch",
      "This credential was signed by a different issuer than the program trusts.",
    );
  }
}
