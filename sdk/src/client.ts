/**
 * The client a dApp holds. One object wires the three parts together: the
 * Althea backend (which confirms an identity and signs a credential), the
 * circuit (which turns that credential into a proof), and the program
 * (which verifies the proof and records the result).
 *
 * The flow, in full:
 *
 * ```ts
 * const althea = createAlthea({ backendUrl, connection, artifacts });
 * const credential = await althea.verifyIdentity({ idType: "NIN", idNumber, dob });
 * const proof = await althea.generateProof(credential, wallet.publicKey);
 * await althea.submitProof(proof, wallet, { dappId: MY_PROGRAM_ID });
 * althea.wipeCredential(credential);
 * ```
 *
 * Later, and from anywhere, a dApp only needs the last step:
 *
 * ```ts
 * const { verified } = await althea.checkAttestation(wallet, { dappId: MY_PROGRAM_ID });
 * ```
 */

import {
  ComputeBudgetProgram,
  Transaction,
  type PublicKey,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  decodeAltheaSasData,
  decodeAttestationRecord,
  decodeProgramConfig,
  decodeSasAttestation,
  type ProgramConfig,
} from "./accounts.js";
import { DEFAULT_PROGRAM_ID, VERIFY_COMPUTE_UNITS } from "./constants.js";
import { fromBytes32 } from "./encoding.js";
import { AltheaError, PROGRAM_ERRORS, type AltheaErrorCode } from "./errors.js";
import { attestationAddress, configAddress, sasAttestationAddress } from "./pdas.js";
import {
  assertCredentialFresh,
  assertProofMatchesIssuer,
  assertProofMatchesWallet,
  generateProof,
  verifyProofLocally,
} from "./prove.js";
import { verifyAndAttestInstructionFromProof } from "./instructions.js";
import type {
  AltheaOptions,
  AttestationStatus,
  Credential,
  DappId,
  IdentityDetails,
  IdentityProof,
  SubmitOptions,
  SubmitResult,
  WalletSigner,
} from "./types.js";

/** Backend error codes mapped to the SDK's own. */
const BACKEND_ERRORS: Record<string, AltheaErrorCode> = {
  invalid_request: "invalid_input",
  identity_not_confirmed: "identity_not_confirmed",
  not_eligible: "not_eligible",
  rate_limited: "rate_limited",
  provider_unavailable: "backend_unavailable",
  internal_error: "backend_unavailable",
};

export interface AltheaClient {
  readonly programId: PublicKey;
  verifyIdentity(details: IdentityDetails): Promise<Credential>;
  getIssuerKey(): Promise<{ Ax: string; Ay: string }>;
  generateProof(credential: Credential, wallet: PublicKey): Promise<IdentityProof>;
  verifyProof(proof: IdentityProof): Promise<boolean>;
  getConfig(): Promise<ProgramConfig>;
  buildVerifyTransaction(
    proof: IdentityProof,
    wallet: PublicKey,
    options?: SubmitOptions,
  ): Promise<Transaction>;
  submitProof(
    proof: IdentityProof,
    wallet: WalletSigner,
    options?: SubmitOptions,
  ): Promise<SubmitResult>;
  checkAttestation(
    wallet: PublicKey,
    options?: { dappId?: DappId; maxAgeDays?: number },
  ): Promise<AttestationStatus>;
  checkSasAttestation(
    wallet: PublicKey,
    options?: { dappId?: DappId },
  ): Promise<{ verified: boolean; issuedAt?: Date; expiresAt?: Date | null }>;
  wipeCredential(credential: Credential): void;
}

function invalidBackendResponse(): AltheaError {
  return new AltheaError("backend_unavailable", "The verification service returned an invalid response. Please try again or contact support.");
}

function decimal(value: unknown): value is string {
  return typeof value === "string" && /^\d+$/.test(value);
}

function validCredential(value: unknown): value is Credential {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const c = value as Partial<Credential>;
  return c.version === 1 && decimal(c.idHash) && (c.idType === 1 || c.idType === 2)
    && typeof c.age === "number" && Number.isInteger(c.age) && c.age >= 18 && c.age <= 255
    && typeof c.issuedAt === "number" && Number.isSafeInteger(c.issuedAt) && c.issuedAt > 0
    && decimal(c.signature?.R8x) && decimal(c.signature?.R8y) && decimal(c.signature?.S)
    && decimal(c.issuer?.Ax) && decimal(c.issuer?.Ay);
}

export function createAlthea(options: AltheaOptions): AltheaClient {
  const { connection, artifacts } = options;
  const programId = options.programId ?? DEFAULT_PROGRAM_ID;
  const backendUrl = options.backendUrl.replace(/\/+$/, "");
  const doFetch = options.fetch ?? globalThis.fetch;

  if (typeof doFetch !== "function") {
    throw new AltheaError(
      "invalid_input",
      "No fetch function is available. Pass one in the client options.",
    );
  }

  /** One place for every backend call, so error handling stays uniform. */
  async function callBackend<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await doFetch(`${backendUrl}${path}`, init);
    } catch (error) {
      throw new AltheaError(
        "backend_unavailable",
        "Could not reach the verification service. Check your connection and try again.",
        error,
      );
    }

    const body = (await response.json().catch(() => null)) as
      | { error?: string; message?: string }
      | null;

    if (!response.ok) {
      const code = BACKEND_ERRORS[body?.error ?? ""] ?? "backend_unavailable";
      throw new AltheaError(
        code,
        body?.message ?? "Verification failed. Please try again.",
        body,
      );
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) throw invalidBackendResponse();
    return body as T;
  }

  /** The config, read fresh. It is one small account, so this is cheap. */
  async function getConfig(): Promise<ProgramConfig> {
    const account = await connection.getAccountInfo(configAddress(programId));
    if (account === null) {
      throw new AltheaError(
        "not_initialized",
        "This Althea deployment has not been initialized yet.",
      );
    }
    return decodeProgramConfig(account.data);
  }

  async function buildVerifyTransaction(
    proof: IdentityProof,
    wallet: PublicKey,
    submitOptions: SubmitOptions = {},
  ): Promise<Transaction> {
    const config = await getConfig();

    // All of these are checked on-chain as well. Checking here turns a
    // failed transaction into a clear error before any fee is paid.
    assertProofMatchesWallet(proof, wallet);
    assertProofMatchesIssuer(proof, fromBytes32(config.issuerAx), fromBytes32(config.issuerAy));
    assertCredentialFresh(Number(proof.publicSignals[5]), config.credentialMaxAgeSecs);

    const instructions: TransactionInstruction[] = [
      // Verifying a Groth16 proof costs far more than the default budget.
      ComputeBudgetProgram.setComputeUnitLimit({ units: VERIFY_COMPUTE_UNITS }),
      verifyAndAttestInstructionFromProof(proof, {
        wallet,
        sasCredential: config.sasCredential,
        sasSchema: config.sasSchema,
        dappId: submitOptions.dappId,
        programId,
      }),
    ];

    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
    const transaction = new Transaction({
      feePayer: wallet,
      blockhash,
      lastValidBlockHeight,
    });
    transaction.add(...instructions);
    return transaction;
  }

  async function submitProof(
    proof: IdentityProof,
    wallet: WalletSigner,
    submitOptions: SubmitOptions = {},
  ): Promise<SubmitResult> {
    if (wallet.publicKey === null) {
      throw new AltheaError("wallet_mismatch", "Connect a wallet before submitting a proof.");
    }
    const walletKey = wallet.publicKey;
    const config = await getConfig();
    const transaction = await buildVerifyTransaction(proof, walletKey, submitOptions);
    let signed: Transaction;
    try {
      signed = await wallet.signTransaction(transaction);
    } catch (error) {
      throw new AltheaError("transaction_failed", "Your wallet could not sign the verification transaction. Please try again in your wallet.", error);
    }

    let signature: string;
    try {
      signature = await connection.sendRawTransaction(signed.serialize());
      // The blockhash the transaction was built with bounds how long the
      // network will accept it, so confirmation waits exactly that long.
      const confirmation = await connection.confirmTransaction(
        {
          signature,
          blockhash: transaction.recentBlockhash!,
          lastValidBlockHeight: transaction.lastValidBlockHeight!,
        },
        "confirmed",
      );
      if (confirmation.value.err !== null) {
        throw asAltheaError({ transactionError: confirmation.value.err });
      }
    } catch (error) {
      throw asAltheaError(error);
    }

    const attestationRecord = attestationAddress(walletKey, submitOptions.dappId, programId);
    return {
      signature,
      attestationRecord,
      sasAttestation: sasAttestationAddress(
        config.sasCredential,
        config.sasSchema,
        attestationRecord,
      ),
    };
  }

  /**
   * The question a dApp actually asks: is this wallet a verified adult?
   *
   * One account read, no proof, no backend. A missing account simply means
   * the wallet has never verified.
   *
   * An attestation always expires, at the protocol's `validityDays`, and
   * renewing it needs a fresh identity check. A dApp that wants to re-ask
   * sooner than that can pass `maxAgeDays`: an attestation whose identity
   * check is older than that is reported as expired, so the user is sent to
   * verify again.
   */
  async function checkAttestation(
    wallet: PublicKey,
    checkOptions: { dappId?: DappId; maxAgeDays?: number } = {},
  ): Promise<AttestationStatus> {
    const address = attestationAddress(wallet, checkOptions.dappId, programId);
    const account = await connection.getAccountInfo(address);
    if (account === null) {
      return { verified: false, reason: "not_found", address };
    }

    const record = decodeAttestationRecord(account.data);
    const now = Date.now();
    const tooOld =
      checkOptions.maxAgeDays !== undefined &&
      now - record.issuedAt.getTime() > checkOptions.maxAgeDays * 86_400_000;
    const expired = (record.expiresAt !== null && record.expiresAt.getTime() <= now) || tooOld;
    const verified = !record.revoked && !expired;

    return {
      verified,
      reason: verified ? undefined : record.revoked ? "revoked" : "expired",
      issuedAt: record.issuedAt,
      expiresAt: record.expiresAt,
      revoked: record.revoked,
      issueCount: record.issueCount,
      address,
    };
  }

  /** The same answer read from the SAS mirror, for SAS-aware apps. */
  async function checkSasAttestation(
    wallet: PublicKey,
    checkOptions: { dappId?: DappId } = {},
  ): Promise<{ verified: boolean; issuedAt?: Date; expiresAt?: Date | null }> {
    const config = await getConfig();
    const nonce = attestationAddress(wallet, checkOptions.dappId, programId);
    const address = sasAttestationAddress(config.sasCredential, config.sasSchema, nonce);
    const account = await connection.getAccountInfo(address);
    if (account === null) return { verified: false };

    const attestation = decodeSasAttestation(account.data);
    const { issuedAt } = decodeAltheaSasData(attestation.data);
    const live = attestation.expiry === null || attestation.expiry.getTime() > Date.now();
    return { verified: live, issuedAt, expiresAt: attestation.expiry };
  }

  return {
    programId,

    verifyIdentity(details: IdentityDetails): Promise<Credential> {
      return callBackend<{ credential: Credential }>("/api/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(details),
      }).then((body) => {
        if (!validCredential(body.credential)) throw invalidBackendResponse();
        return body.credential;
      });
    },

    getIssuerKey(): Promise<{ Ax: string; Ay: string }> {
      return callBackend<{ publicKey: { Ax: string; Ay: string } }>("/api/issuer").then(
        (body) => {
          if (!body.publicKey || !decimal(body.publicKey.Ax) || !decimal(body.publicKey.Ay)) throw invalidBackendResponse();
          return body.publicKey;
        },
      );
    },

    generateProof(credential: Credential, wallet: PublicKey): Promise<IdentityProof> {
      return generateProof(credential, wallet, artifacts);
    },

    verifyProof(proof: IdentityProof): Promise<boolean> {
      return verifyProofLocally(proof, artifacts);
    },

    getConfig,
    buildVerifyTransaction,
    submitProof,
    checkAttestation,
    checkSasAttestation,

    /**
     * Overwrites a credential's fields once it has been used.
     *
     * This is housekeeping, not a guarantee: JavaScript strings are
     * immutable, so the original values stay in memory until the garbage
     * collector reclaims them. What it does ensure is that a credential
     * left in application state cannot be reused by accident.
     */
    wipeCredential(credential: Credential): void {
      credential.idHash = "0";
      credential.age = 0;
      credential.issuedAt = 0;
      credential.idType = 0;
      credential.signature = { R8x: "0", R8y: "0", S: "0" };
      credential.issuer = { Ax: "0", Ay: "0" };
    },
  };
}

/** Turns a Solana error into an Althea error, naming the program's own. */
export function asAltheaError(error: unknown): AltheaError {
  if (error instanceof AltheaError) return error;

  const logs = (error as { logs?: string[] })?.logs ?? [];
  const fromLogs = logs.join("\n");
  const match = /custom program error: 0x([0-9a-fA-F]+)/.exec(fromLogs);
  const transactionError = (error as { transactionError?: unknown })?.transactionError;
  const instructionError = typeof transactionError === "object" && transactionError !== null
    ? (transactionError as { InstructionError?: unknown }).InstructionError : undefined;
  const detail = Array.isArray(instructionError) ? instructionError[1] : undefined;
  const custom = typeof detail === "object" && detail !== null ? (detail as { Custom?: unknown }).Custom : undefined;
  const code = match ? Number.parseInt(match[1]!, 16)
    : typeof custom === "number" && Number.isInteger(custom) ? custom : undefined;
  const known = code !== undefined ? PROGRAM_ERRORS[code] : undefined;

  if (known) return new AltheaError(known.code, known.message, error);
  return new AltheaError(
    "transaction_failed",
    "The verification transaction failed. Please try again.",
    error,
  );
}
