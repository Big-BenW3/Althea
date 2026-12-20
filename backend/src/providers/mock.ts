/**
 * Stand-in provider for local development and tests. It never calls the
 * network. config.ts refuses to start with it when NODE_ENV=production.
 *
 * Rules, so tests can reach every branch:
 *   id number starting with "0"   -> not found
 *   date of birth 1900-01-01      -> date of birth mismatch
 *   anything else                 -> confirmed with the claimed date of birth
 */

import type { IdentityClaim, IdentityProvider, IdentityResult } from "./types.js";

export class MockProvider implements IdentityProvider {
  readonly name = "mock";

  async confirm(claim: IdentityClaim): Promise<IdentityResult> {
    if (claim.idNumber.startsWith("0")) return { confirmed: false, reason: "not_found" };
    if (claim.dateOfBirth === "1900-01-01") return { confirmed: false, reason: "dob_mismatch" };
    return { confirmed: true, dateOfBirth: claim.dateOfBirth };
  }
}
