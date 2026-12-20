# Component responsibilities

[Backend](backend.md) · [Circuit](circuit.md) · [Solana program](program.md) · [SDK](sdk.md)

| Component | Owns | Receives | Produces |
|---|---|---|---|
| Backend | Provider lookup and credential issuance | NIN/BVN, DOB | Signed credential |
| Circuit | Statement and public/private signal contract | Credential, issuer key, wallet, issue time | Proof-compatible witness and nullifier |
| Solana program | Verification, policy, identity binding, records, SAS CPI | Proof and transaction signer | Althea records and SAS attestation |
| SDK | Application workflow, device-side proving, transactions and reads | Backend URL, RPC connection, artifacts, wallet | Proofs, transaction results, verification status |

Light Protocol's groth16-solana is the verification library used inside the Solana program. CPI is the mechanism used to call SAS. SAS is the separate on-chain attestation registry. None replaces the backend's responsibility to establish the identity facts.

The component documents describe current code, including private helpers where useful. The subsequent local run passed94cases; see [the execution report](../TEST-RESULTS.md). See [the test plan](../TEST-PLAN.md), [environment inventory](../ENVIRONMENT.md), and [freshness/expiry guide](../POLICIES.md).

Latest validation:105local tests and the external NIN/BVN [Dojah sandbox flow](../DOJAH-SANDBOX.md) passed.
