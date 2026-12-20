/**
 * Checks the body of POST /api/verify before anything is sent to the
 * identity provider. Rejecting bad input here costs nothing; a provider
 * lookup costs money.
 */

import { ID_TYPE_CODE } from "./constants.js";
import { normaliseDate } from "./dates.js";
import type { IdentityClaim } from "./providers/types.js";

export type Validation =
  | { ok: true; claim: IdentityClaim }
  | { ok: false; errors: string[] };

const EARLIEST_DATE_OF_BIRTH = "1900-01-01";

export function validateVerifyRequest(body: unknown, today: Date = new Date()): Validation {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }
  const { idType, idNumber, dob } = body as Record<string, unknown>;
  const errors: string[] = [];

  const typeOk = typeof idType === "string" && Object.hasOwn(ID_TYPE_CODE, idType);
  if (!typeOk) errors.push('idType must be "NIN" or "BVN".');

  // Both NIN and BVN are exactly 11 digits. Surrounding spaces are forgiven.
  const id = typeof idNumber === "string" ? idNumber.trim() : "";
  if (!/^\d{11}$/.test(id)) errors.push("idNumber must be a string of exactly 11 digits.");

  // The date must be written exactly as YYYY-MM-DD and be a real past date.
  const date = typeof dob === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dob.trim())
    ? normaliseDate(dob)
    : null;
  if (date === null) {
    errors.push("dob must be a real date in YYYY-MM-DD format.");
  } else if (date >= today.toISOString().slice(0, 10)) {
    errors.push("dob must be in the past.");
  } else if (date < EARLIEST_DATE_OF_BIRTH) {
    errors.push(`dob must not be before ${EARLIEST_DATE_OF_BIRTH}.`);
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    claim: { idType: idType as IdentityClaim["idType"], idNumber: id, dateOfBirth: date! },
  };
}
