/**
 * Values shared with the circuit. If any of these change, the circuit must
 * change with them (circuit/circuits/althea.circom) and be set up again.
 */

/** Tag mixed into the hash the issuer signs. ASCII "ALTC". */
export const DOMAIN_CREDENTIAL = 1095517251n;

/** Numeric id types as the circuit sees them. */
export const ID_TYPE_CODE = { NIN: 1n, BVN: 2n } as const;
export type IdType = keyof typeof ID_TYPE_CODE;

/** The circuit rejects anyone younger than this. */
export const MINIMUM_AGE = 18;

/** The circuit stores age in 8 bits, so this is the largest age it accepts. */
export const MAXIMUM_AGE = 255;

/** Format version of the credential JSON returned to the SDK. */
export const CREDENTIAL_VERSION = 1;
