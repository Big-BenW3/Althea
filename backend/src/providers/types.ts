import type { IdType } from "../constants.js";

/** What the caller claims about themselves. */
export interface IdentityClaim {
  idType: IdType;
  idNumber: string;
  /** YYYY-MM-DD */
  dateOfBirth: string;
}

/**
 * The provider's answer. On success it carries the date of birth the
 * provider vouches for, which is the only personal detail the issuer needs.
 */
export type IdentityResult =
  | { confirmed: true; dateOfBirth: string }
  | { confirmed: false; reason: "not_found" | "dob_mismatch" };

/** Anything that can confirm a Nigerian identity document. */
export interface IdentityProvider {
  readonly name: string;
  confirm(claim: IdentityClaim): Promise<IdentityResult>;
}

/**
 * The provider could not give a usable answer (outage, bad credentials,
 * empty wallet, unexpected response). The claim is neither confirmed nor
 * denied, so the request must fail rather than guess.
 */
export class ProviderUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderUnavailableError";
  }
}
