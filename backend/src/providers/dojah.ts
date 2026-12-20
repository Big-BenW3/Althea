/**
 * Dojah identity provider (https://docs.dojah.io).
 *
 * NIN  GET /api/v1/kyc/nin?nin=...          returns the full record; we read
 *                                           only the date of birth.
 * BVN  GET /api/v1/kyc/bvn?bvn=...&dob=...  "validate" endpoint; returns only
 *                                           match flags, no personal data.
 *
 * Both need the headers `AppId` and `Authorization` (the secret key as-is,
 * with no "Bearer" prefix).
 *
 * Response shapes are read defensively. If an expected field is missing we
 * throw ProviderUnavailableError instead of assuming a match.
 */

import { normaliseDate } from "../dates.js";
import {
  ProviderUnavailableError,
  type IdentityClaim,
  type IdentityProvider,
  type IdentityResult,
} from "./types.js";

const TIMEOUT_MS = 10_000;

export class DojahProvider implements IdentityProvider {
  readonly name = "dojah";

  constructor(
    private readonly baseUrl: string,
    private readonly appId: string,
    private readonly secretKey: string,
    /** Replaceable so tests can run without the network. */
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  confirm(claim: IdentityClaim): Promise<IdentityResult> {
    return claim.idType === "NIN" ? this.confirmNin(claim) : this.confirmBvn(claim);
  }

  /** Looks the NIN up and compares the record's date of birth with the claim. */
  private async confirmNin(claim: IdentityClaim): Promise<IdentityResult> {
    const entity = await this.get("/api/v1/kyc/nin", { nin: claim.idNumber });
    if (entity === null) return { confirmed: false, reason: "not_found" };

    // Dojah documents `date_of_birth`; older responses used `birthdate`.
    const recordDob = normaliseDate(entity.date_of_birth ?? entity.birthdate);
    if (recordDob === null) {
      throw new ProviderUnavailableError("Dojah NIN response had no readable date of birth");
    }

    // Knowing the date of birth is the caller's proof that the NIN is theirs.
    if (recordDob !== claim.dateOfBirth) return { confirmed: false, reason: "dob_mismatch" };
    return { confirmed: true, dateOfBirth: recordDob };
  }

  /** Asks Dojah whether the claimed date of birth matches the BVN record. */
  private async confirmBvn(claim: IdentityClaim): Promise<IdentityResult> {
    const entity = await this.get("/api/v1/kyc/bvn", {
      bvn: claim.idNumber,
      dob: claim.dateOfBirth,
    });
    if (entity === null) return { confirmed: false, reason: "not_found" };

    // `bvn` is either the masked number or { value, status }.
    if (typeof entity.bvn === "object" && entity.bvn !== null && entity.bvn.status === false) {
      return { confirmed: false, reason: "not_found" };
    }

    // The match flag for the date of birth. It must be explicitly true.
    const dobStatus = entity.date_of_birth?.status ?? entity.dob?.status;
    if (dobStatus === true) return { confirmed: true, dateOfBirth: claim.dateOfBirth };
    if (dobStatus === false) return { confirmed: false, reason: "dob_mismatch" };
    throw new ProviderUnavailableError("Dojah BVN response had no date of birth match flag");
  }

  /**
   * Calls Dojah and returns the `entity` object, or null when Dojah says
   * the record does not exist. Every other failure throws.
   */
  private async get(path: string, query: Record<string, string>): Promise<any | null> {
    const url = `${this.baseUrl}${path}?${new URLSearchParams(query)}`;

    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: "GET",
        headers: { AppId: this.appId, Authorization: this.secretKey },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      // The URL contains the id number: never attach the original network error.
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new ProviderUnavailableError("Dojah request timed out. Retry shortly.");
      }
      throw new ProviderUnavailableError("Could not reach Dojah. Check network connectivity and retry shortly.");
    }

    // 400 and 404 mean "no such record". Everything else that is not a
    // success is a problem on our side or Dojah's (401 bad keys, 402 empty
    // wallet, 424 upstream down, 429 rate limited, 5xx).
    if (response.status === 400 || response.status === 404) return null;
    if (!response.ok) {
      const guidance: Record<number, string> = {
        401: "Dojah authentication failed (401). Check the AppId and the key for the selected sandbox/live environment.",
        403: "Dojah permission denied (403). Check that this app can access the requested verification service.",
        402: "Dojah account balance is insufficient (402). Check billing or contact Dojah support for sandbox access.",
        424: "Dojah's identity source is unavailable (424). Retry shortly.",
        429: "Dojah rate limit reached (429). Wait before retrying.",
      };
      throw new ProviderUnavailableError(guidance[response.status] ?? `Dojah returned HTTP${response.status}. Retry later; check Dojah's status if the issue persists.`);
    }

    let body: any;
    try {
      body = await response.json();
    } catch {
      throw new ProviderUnavailableError("Dojah returned a response that was not JSON");
    }

    const entity = body?.entity;
    if (typeof entity !== "object" || entity === null) return null;
    return entity;
  }
}
