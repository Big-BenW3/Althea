# Anchor program — verification, policy, state, and SAS

## Responsibility and boundary

The program validates proof submissions against its configured issuer and transaction signer, applies freshness and attestation-lifetime policy, binds a document nullifier to a wallet, manages per-dApp records, and mirrors status into SAS. It does not look up NIN/BVN records or issue backend credentials.

## Program instructions

| Function in programs/althea/src/lib.rs | Responsibility |
|---|---|
| initialize | Require the upgrade authority, create config, store issuer/SAS settings and policy |
| set_issuer_key | Config-authority change of trusted issuer public key |
| set_sas_accounts | Config-authority change of SAS credential/schema addresses |
| set_authority | Transfer config administration |
| set_policy | Validate and update validity_days and credential_max_age_secs |
| verify_and_attest | Check signed issue-time freshness; verify proof; enforce nullifier-wallet binding; create/renew Althea record; close/recreate SAS mirror |
| revoke_attestation | Authority-only revocation and closure of the SAS mirror |
| reinstate_attestation | Lift revocation, leave the record expired so it must qualify again |
| check_policy (private helper) | Validate supported policy ranges |

## Verification and build helpers

| Function | Responsibility |
|---|---|
| verifier.rs: wallet_limbs | Convert the signing wallet into the two circuit public-input values |
| verifier.rs: timestamp_field | Validate/encode positive issue time for the public-input array |
| verifier.rs: verify_identity_proof | Assemble six public inputs, construct Light Protocol's Groth16Verifier, call verify |
| build.rs: main | Generate the embedded Rust verification-key constants from keys/ JSON and provenance |
| build.rs: parse_sha256 | Decode the recorded proving-key digest |
| state.rs: AttestationRecord.is_valid | Check issued record, revocation flag, and expiry; it retains a legacy zero-expiry convention even though current issuance policy refuses permanent records |

Light Protocol's groth16-solana library performs **the actual proof verification** using Solana BN254 syscalls. It is compiled into Althea. It is not an external Light verifier CPI and does not add compressed accounts in this implementation.

## SAS and CPI helpers

| Function in sas.rs | Responsibility |
|---|---|
| attestation_data | Encode version, dApp ID, and issue time according to the SAS schema |
| create_attestation | Build and invoke the SAS create instruction using invoke_signed |
| close_attestation | Build/invoke SAS close; return rent to the supplied refund account |
| attestation_exists | Check SAS ownership and nonempty data for the mirror account |

CPI means cross-program invocation. Althea signs SAS requests with its sas-authority PDA. The SAS Credential must authorize that PDA; the Schema must match the payload layout. SAS provides the interoperable registry while Althea supplies the identity-proof/policy checks.

## State

| Account | Meaning |
|---|---|
| ProgramConfig | Authority, trusted issuer, SAS addresses, policy, PDA bumps |
| NullifierRecord | Wallet claiming this document-derived identity and first verification time |
| AttestationRecord | Wallet/dApp status, signed check time, expiry, revocation, issue count |

These records and SAS metadata are public. No raw NIN/BVN, DOB, or private signature is stored by these account layouts.

## Where program tests actually live

anchor/tests is currently empty. No Rust #[test] cases were found in lib.rs, state.rs, verifier.rs, or sas.rs, and Anchor.toml has no [scripts] test entry. The existing on-chain behavior suite is **sdk/test/program.test.ts: 31 declared cases**, executed against Althea and SAS compiled binaries in LiteSVM.

Do not treat an unconfigured anchor test command or a zero-test cargo result as evidence that program behavior passed. Rebuild the current program, deliberately refresh its fixture, and run the program suite described in [the test plan](../TEST-PLAN.md).

[Freshness and expiry](../POLICIES.md) · [Environment inventory](../ENVIRONMENT.md)
