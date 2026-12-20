# Althea architecture and responsibilities

Detailed guides: [component/function reference](docs/components/README.md), [policies](docs/POLICIES.md), [test plan](docs/TEST-PLAN.md), [environment inventory](docs/ENVIRONMENT.md).

This describes the current Desktop/althea code, not an earlier Ubuntu copy. The review is based on source and configuration reading; it does not establish that a fresh build or a deployed program behaves as documented.

## Scope

Althea is infrastructure for proving that a wallet holder has an issuer-signed, recently checked Nigerian NIN/BVN credential meeting an adult-age rule. It is currently a verified-adult protocol, not an arbitrary-claims proof engine. The repository contains the issuer, circuit, Solana program, and client SDK; it does not contain a complete end-user web application.

## Request-to-attestation flow

1. An application calls the SDK's verifyIdentity with idType, idNumber, and dob.
2. The backend validates the request, calls the configured identity provider, compares/matches the date of birth, and computes age from the confirmed result.
3. The backend returns a signed credential containing idHash, idType, age, issuedAt, signature, and issuer public key. The raw identity number and DOB are not returned in that credential.
4. The SDK builds the circuit input from the credential and intended wallet. snarkjs generates a Groth16 proof locally using the WASM and proving key; it is checked locally before submission.
5. The wallet signs the transaction. The Anchor program checks credential freshness, verifies the proof, and creates or updates its own state.
6. The program invokes SAS to mirror the attestation. Renewals close and replace the prior SAS attestation; revocation closes the SAS mirror and marks the Althea record revoked.
7. An application reads the Althea record, or the SAS mirror, through the SDK to determine verification status.

## backend/ — issuer and provider boundary

- src/server.ts loads configuration and composes provider, issuer, and HTTP app.
- src/app.ts exposes GET /health, GET /api/issuer, and POST /api/verify. It adds request validation, rate limiting, CORS, small-body limits, and generic errors.
- src/providers/dojah.ts implements NIN record DOB comparison and BVN DOB-match handling; external failures become provider-unavailable responses. The existing tests stub these responses and do not establish live provider compatibility.
- src/crypto.ts derives an identity hash with an issuer-held pepper and signs the credential using circomlibjs. The backend is responsible for truthful issuance; proof verification does not independently query Dojah.
- src/config.ts rejects the mock provider when NODE_ENV is production. The default service port is 3001.
- No database implementation is present for identity records. Requests still reach the backend and identity provider; this is not a claim about provider, infrastructure, or transport retention.

## circuit/ — the statement being proved

- circuits/althea.circom constrains identity type, adult age, issuer signature, signed issue time, and wallet-bound public inputs.
- Private signals: identity hash, identity type, age, and the signature's three components.
- Public signals, in emitted order: nullifier, issuerAx, issuerAy, walletHi, walletLo, issuedAt.
- scripts/setup.sh is explicitly a development setup and generates proof artifacts. It is not run automatically during package-manager migration.
- scripts/export.sh copies WASM/proving key/verification key to sdk/artifacts and the verification key plus proving-key digest to anchor/programs/althea/keys.
- Circuit, issuer, SDK encoding, verification-key data, and program public-input ordering must remain compatible.

## anchor/ — Althea's own Solana program

- programs/althea/src/lib.rs implements initialization, issuer/SAS/authority settings, verification and attestation, revocation, reinstatement, and policy updates.
- programs/althea/src/verifier.rs builds six public inputs from the supplied nullifier/time, configured issuer, and transaction signer, then calls groth16-solana.
- programs/althea/src/state.rs defines ProgramConfig, NullifierRecord, and AttestationRecord.
- programs/althea/build.rs compiles the JSON verification key into the program at build time.
- Credential freshness and attestation validity are different: a short issue-time window controls admission; the configured validity period controls how long accepted attestations last. A credential can be reused while it remains inside the admission window, including the renewal behavior covered by tests.
- Nullifier records bind one document-derived identity to one wallet. NIN and BVN are separate identity types; the code does not establish one unique person across both document systems.

## Light Protocol library, syscalls, CPI, and SAS

| Item | Current responsibility |
|---|---|
| Light Protocol groth16-solana | Rust library dependency for Groth16 verification, compiled into Althea's program |
| Solana BN254 syscalls | Runtime operations used by that library to perform the verification computation |
| CPI | Cross-program invocation: Althea calls another Solana program; it is a mechanism, not another service |
| SAS | Separate on-chain attestation registry used for interoperable credential/schema/attestation records |

There is no Light Protocol compressed-account workflow in the current source. Groth16 verification is not implemented as a CPI into a Light Protocol verifier program. The explicit external CPI integration in src/sas.rs is into SAS via invoke_signed. Anchor also uses system-program operations for account creation.

Althea signs SAS calls using its sas-authority PDA. Deployment setup must authorize that PDA in the SAS Credential and create the matching Schema. SAS accepts attestations under its authorized-signing rules; Althea is the component enforcing the identity proof and freshness policy.

The SAS payload defined here contains version, dapp_id, and issued_at (layout 0,13,8). SAS also stores its own credential, schema, nonce, signer, expiry, and related metadata. Althea uses its attestation-record address as the SAS nonce.

## sdk/ — application-facing library

- src/client.ts orchestrates backend calls, transaction construction/submission, and record reads.
- src/prove.ts prepares circuit inputs, generates and locally verifies proofs, and checks issuer/wallet/freshness compatibility.
- src/instructions.ts serializes Althea instructions; src/sas-admin.ts serializes SAS setup instructions.
- src/pdas.ts derives account addresses; src/accounts.ts decodes Althea and SAS layouts; src/encoding.ts handles byte formats.
- src/node.ts is the Node-only artifact loader; browser callers provide artifact URLs.
- scripts/setup-deployment.ts reads the issuer key, creates/updates SAS setup, and initializes/updates Althea. It is an administrative transaction script, not a normal user verification endpoint. Its fallback backend URL is port8080, while the backend defaults to3001; configure this explicitly until harmonized.
- test/harness.ts imports the real backend issuer and loads the checked-in Althea/SAS compiled fixtures into LiteSVM. Rebuilding current source and refreshing fixtures is necessary before treating fixture tests as release evidence.

## Privacy boundary

Raw NIN/BVN, DOB, age, and the private credential signature are not submitted as public proof inputs by this code. The chain still exposes the submitting wallet, nullifier, issuer key, signed check time, program records, and SAS metadata. Per-dApp records are publicly addressable. This is selective disclosure and data minimization, not complete wallet or transaction anonymity.

The issuer and provider remain trusted for factual identity checks. Knowing a number and DOB is not a liveness check. The development setup and production key-management requirements are already called out in the original documentation and remain release work.

References: [Light Protocol verifier library](https://github.com/Lightprotocol/groth16-solana), [Solana Attestation Service](https://github.com/solana-foundation/solana-attestation-service).
