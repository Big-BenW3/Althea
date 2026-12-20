/** Stable codes a dApp can switch on. Messages are safe to show to users. */
export type AltheaErrorCode =
  | "invalid_input"
  | "identity_not_confirmed"
  | "not_eligible"
  | "rate_limited"
  | "backend_unavailable"
  | "proof_failed"
  | "wallet_mismatch"
  | "issuer_mismatch"
  | "not_initialized"
  | "identity_bound_to_another_wallet"
  | "attestation_revoked"
  | "attestation_not_revoked"
  | "unauthorized"
  | "validity_too_long"
  | "invalid_policy"
  | "credential_too_old"
  | "credential_from_future"
  | "wrong_sas_account"
  | "transaction_failed";

export class AltheaError extends Error {
  constructor(
    readonly code: AltheaErrorCode,
    message: string,
    /** The underlying error or program logs, for debugging. */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "AltheaError";
  }
}

/**
 * Custom error numbers of the on-chain program. Anchor numbers them from
 * 6000 in the order they appear in anchor/programs/althea/src/errors.rs.
 */
export const PROGRAM_ERRORS: Record<number, { code: AltheaErrorCode; message: string }> = {
  6000: {
    code: "proof_failed",
    message: "The proof was rejected on-chain. It may be for another wallet or issuer.",
  },
  6001: {
    code: "identity_bound_to_another_wallet",
    message: "This identity is already linked to a different wallet.",
  },
  6002: {
    code: "attestation_revoked",
    message: "This attestation was revoked and cannot be renewed.",
  },
  6003: { code: "attestation_not_revoked", message: "This attestation is not revoked." },
  6004: { code: "unauthorized", message: "Only the program authority may do this." },
  6005: {
    code: "unauthorized",
    message: "Only the program's upgrade authority may initialize it.",
  },
  6006: {
    code: "validity_too_long",
    message: "The validity period must be between 1 day and the maximum.",
  },
  6007: {
    code: "wrong_sas_account",
    message: "An attestation service account was not the expected one.",
  },
  6008: {
    code: "credential_too_old",
    message: "Your identity check has expired. Verify your identity again to continue.",
  },
  6009: {
    code: "credential_from_future",
    message: "This credential is dated in the future. Check your device clock and try again.",
  },
  6010: {
    code: "invalid_policy",
    message: "The credential age limit is outside the allowed range.",
  },
};
