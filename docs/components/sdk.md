# SDK — application API, proof generation, and Solana interaction

## Responsibility and boundary

The SDK connects the other three components for a consuming app. It contacts the issuer, generates proofs on the user's device, builds/submits wallet transactions, and reads verification records. It does not perform provider lookups itself, hold the issuer signing secret, or decide the on-chain policy.

## High-level client functions

| Function | Responsibility |
|---|---|
| createAlthea | Compose the client from backendUrl, RPC connection, artifacts, optional program ID/fetch |
| verifyIdentity | Send identity details to the backend and return the credential |
| getIssuerKey | Read issuer public key from the backend |
| generateProof | Call the proving helper for a credential and intended wallet |
| verifyProof | Locally verify a supplied proof |
| getConfig | Read/decode the Althea configuration account |
| buildVerifyTransaction | Read policy, perform wallet/issuer/freshness checks, add compute budget and verify instruction |
| submitProof | Ask the wallet to sign, submit, await confirmation, return transaction and record addresses |
| checkAttestation | Read Althea record and evaluate revocation, expiry, optional maxAgeDays using local time |
| checkSasAttestation | Read SAS mirror and evaluate its expiry using local time |
| wipeCredential | Overwrite fields on the credential object; it cannot guarantee erasure of immutable JavaScript values |
| asAltheaError | Map known program errors/logs to SDK errors |
| callBackend (private client helper) | Perform HTTP calls and map backend errors |

## Proving and artifact helpers

| Function in src/prove.ts or src/node.ts | Responsibility |
|---|---|
| buildCircuitInput | Map credential fields and wallet limbs to circuit signals |
| generateProof | Run snarkjs.fullProve, locally verify, check wallet |
| verifyProofLocally | Verify against supplied verification key and public signals |
| terminateProver | Shut down snarkjs Node worker threads after scripts/tests finish |
| nullifierOf | Read public signal zero |
| assertProofMatchesWallet | Compare wallet limbs with proof signals |
| assertProofMatchesIssuer | Compare issuer coordinates with proof signals |
| assertCredentialFresh | Apply the client's stale-credential check with a 30-second safety margin |
| loadArtifacts | Node-only loader for WASM/zkey paths and verification-key JSON |

## Serialization, addresses, and account readers

| File | Functions and responsibility |
|---|---|
| encoding.ts | toBytes32/fromBytes32: integer byte conversion; walletLimbs: wallet splitting; packProof: proof packing; dappIdBytes: dApp ID normalization; u32le/i64le/lengthPrefixed/concat: wire-format helpers |
| pdas.ts | configAddress, nullifierAddress, attestationAddress, sasAuthorityAddress: Althea PDAs; sasCredentialAddress, sasSchemaAddress, sasAttestationAddress, sasEventAuthorityAddress: SAS PDAs |
| instructions.ts | programDataAddress; initializeInstruction; setPolicyInstruction; setIssuerKeyInstruction; setSasAccountsInstruction; setAuthorityInstruction; verifyAndAttestInstruction/FromProof; revokeAttestationInstruction; reinstateAttestationInstruction: construct transaction instructions without network access |
| instructions.ts private helpers | readonly/writable/signer build account metadata; revocationInstruction shares the revoke/reinstate wire layout |
| sas-admin.ts | createCredentialInstruction, createSchemaInstruction, changeAuthorizedSignersInstruction: administrative SAS instruction builders |
| accounts.ts | decodeProgramConfig, decodeNullifierRecord, decodeAttestationRecord, decodeSasAttestation, decodeAltheaSasData, decodeSasSchema, decodeSasCredential: decode the corresponding byte layouts |
| accounts.ts private helpers | Reader.bytes/pubkey/u8/bool/u32/i64 handle sequential reads; expectTag validates discriminators; timestamp converts stored times |
| errors.ts | AltheaError and PROGRAM_ERRORS define application-facing error codes/messages |
| index.ts | Public package export surface |

## Deployment script

scripts/setup-deployment.ts has main, loadKeypair, and send helpers. It reads the issuer key; creates/updates SAS credential authorization and schema; initializes or updates Althea settings. It signs real transactions when run against a real cluster. It is not a prerequisite for local mocked/LiteSVM tests.

## Configuration and tests

The reusable library takes explicit options; it does not automatically read a frontend .env. The administrative script reads six ALTHEA_* environment variables but does **not** import dotenv. See [the environment inventory](../ENVIRONMENT.md).

Current SDK coverage totals **69 cases**: 23 encoding/address/instruction cases, six Buffer/Uint8Array account-reader regressions, eight client-error cases, 31 program/LiteSVM cases, and one HTTP-to-SAS flow. The 31 program cases are also the Anchor track and must be counted only once. Browser consumption and all possible HTTP/RPC failure paths are not comprehensively covered.

[Policies](../POLICIES.md) · [Test plan](../TEST-PLAN.md)

The local run passed; see [the execution report](../TEST-RESULTS.md). Reader numeric fields now respect byte offsets for Buffer and Uint8Array views.

client.ts private helpers decimal, validCredential, and invalidBackendResponse validate HTTP response shape; submitProof handles wallet signing failures and failed confirmation values. asAltheaError maps both logs and structured confirmation errors. [Current sandbox evidence](../DOJAH-SANDBOX.md).
