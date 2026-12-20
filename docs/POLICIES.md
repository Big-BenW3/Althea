# Credential freshness and attestation expiry

These are separate policies enforced at different points.

| Policy | What it means | Current source behavior |
|---|---|---|
| Credential issue time | When the provider confirmed the identity | Backend stamps issuedAt after provider response and signs it into the credential |
| Credential admission window | How recent that check must be when submitted | Program config credential_max_age_secs; suggested default1800seconds, allowed60..86400 |
| Future-time tolerance | Small difference allowed between issuer and cluster clocks | Program rejects issuedAt later than cluster time +120seconds |
| Attestation lifetime | How long an accepted record remains valid | Config validity_days; suggested default60days, allowed1..365; expiry calculated from acceptance time |
| Application recheck age | A consuming app may demand a more recent identity check | SDK checkAttestation maxAgeDays compares local time with recorded signed issuedAt |
| Revocation | Authority ends verification before ordinary expiry | Althea record flagged revoked and SAS mirror closed |
| Reinstatement | Permit the wallet to qualify again | Revocation lifted but record set expired; a qualifying proof is still needed |

The defaults above are suggested by the SDK/deployment script. The actual program policy is whatever the authority initialized or later set within its allowed ranges.

## Example

A credential issued at12:00 with a30-minute admission window may be accepted by the program through12:30 under its age check. The SDK leaves a30-second safety margin, so it can reject earlier to avoid a stale transaction. If accepted at12:05 with a60-day lifetime, the attestation expires60days after12:05.

The circuit proves the issuer-signed issue time; it has no live wall-clock input and does not itself enforce current freshness. The program uses the Solana cluster clock. The SDK's preliminary checks and record reads use the client device clock.

A credential can be submitted or used to renew while it is still within the freshness window. The code does not require a separate Dojah request for every transaction inside that window. After a long-lived attestation expires, the old credential will normally be stale and the user must obtain a fresh provider-backed credential.

Updating the configured policy applies to subsequent issuance/renewal; it does not retroactively rewrite existing expiry fields. Rotating the issuer public key changes which credentials/proofs can be admitted; existing accepted attestations retain their stored lifetime unless separately revoked.

Current issuance refuses zero lifetime. Some state/SDK decoders still recognize legacy zero timestamps as never-expiring; that convention should be reconciled/documented during cleanup and tested deliberately.

See [program functions](components/program.md), [SDK functions](components/sdk.md), and [the test plan](TEST-PLAN.md).
