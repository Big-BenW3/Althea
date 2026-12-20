/**
 * Althea SDK — zero-knowledge identity verification on Solana.
 *
 * Most apps need two things from this package: `createAlthea` to run a
 * verification, and `checkAttestation` on the client it returns to read the
 * result later. Everything else is exported so an app can build its own
 * flow: the instruction builders, the address derivations, the account
 * decoders and the proving functions all work on their own.
 *
 * Node applications can load the circuit files with `loadArtifacts` from
 * `@althea/sdk/node`; browsers should serve them and pass their URLs.
 */

export { createAlthea, asAltheaError, type AltheaClient } from "./client.js";
export { AltheaError, PROGRAM_ERRORS, type AltheaErrorCode } from "./errors.js";

export {
  DEFAULT_CREDENTIAL_MAX_AGE_SECS,
  DEFAULT_PROGRAM_ID,
  DEFAULT_VALIDITY_DAYS,
  GLOBAL_DAPP_ID,
  MAX_VALIDITY_DAYS,
  SAS_CREDENTIAL_NAME,
  SAS_PROGRAM_ID,
  SAS_SCHEMA_DESCRIPTION,
  SAS_SCHEMA_FIELDS,
  SAS_SCHEMA_LAYOUT,
  SAS_SCHEMA_NAME,
  SAS_SCHEMA_VERSION,
  SEEDS,
  VERIFY_COMPUTE_UNITS,
} from "./constants.js";

export {
  concat,
  dappIdBytes,
  FIELD_ORDER,
  fromBytes32,
  i64le,
  lengthPrefixed,
  packProof,
  toBytes32,
  u32le,
  walletLimbs,
} from "./encoding.js";

export {
  attestationAddress,
  configAddress,
  nullifierAddress,
  sasAttestationAddress,
  sasAuthorityAddress,
  sasCredentialAddress,
  sasEventAuthorityAddress,
  sasSchemaAddress,
} from "./pdas.js";

export {
  decodeAltheaSasData,
  decodeAttestationRecord,
  decodeNullifierRecord,
  decodeProgramConfig,
  decodeSasAttestation,
  decodeSasCredential,
  decodeSasSchema,
  type AttestationRecord,
  type NullifierRecord,
  type ProgramConfig,
  type SasAttestation,
} from "./accounts.js";

export {
  initializeInstruction,
  INSTRUCTION_TAGS,
  programDataAddress,
  reinstateAttestationInstruction,
  revokeAttestationInstruction,
  setAuthorityInstruction,
  setIssuerKeyInstruction,
  setPolicyInstruction,
  setSasAccountsInstruction,
  verifyAndAttestInstruction,
  verifyAndAttestInstructionFromProof,
} from "./instructions.js";

export {
  changeAuthorizedSignersInstruction,
  createCredentialInstruction,
  createSchemaInstruction,
} from "./sas-admin.js";

export {
  assertCredentialFresh,
  assertProofMatchesIssuer,
  assertProofMatchesWallet,
  buildCircuitInput,
  generateProof,
  nullifierOf,
  terminateProver,
  verifyProofLocally,
  type CircuitInput,
} from "./prove.js";

export type {
  AltheaOptions,
  AttestationStatus,
  CircuitArtifacts,
  Credential,
  DappId,
  Groth16Proof,
  IdentityDetails,
  IdentityProof,
  IdType,
  SubmitOptions,
  SubmitResult,
  WalletSigner,
} from "./types.js";
