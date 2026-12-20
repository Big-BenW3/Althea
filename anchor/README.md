# anchor

Component responsibilities and function reference: [docs/components/program.md](../docs/components/program.md).

Testing: [test plan](../docs/TEST-PLAN.md). Configuration: [environment inventory](../docs/ENVIRONMENT.md).

The Solana program. It verifies Althea proofs on-chain and records who is
verified. It never sees or stores personal data.

```sh
anchor keys sync      # use a program id you hold the key for
anchor build
anchor deploy --provider.cluster devnet
```

Built with Anchor 1.2.2 and the Agave 4.1.2 toolchain. Groth16 verification
uses Light Protocol's `groth16-solana` 0.3.1 as a library — the pairing runs
on Solana's own BN254 syscalls, not through a call to another program.
`build.rs` compiles `keys/verification_key.json` into the binary, so a
program and a circuit setup always travel together.

The full protocol is exercised against this compiled binary by the SDK's
test suite; see `sdk/test/program.test.ts`.

## Instructions

| Instruction | Who | What |
|---|---|---|
| `initialize` | upgrade authority | Stores the issuer key, the SAS accounts and the re-check policy. Checks the caller against the program's own upgrade authority, so nobody can claim a fresh deployment |
| `verify_and_attest` | any wallet | Verifies a proof, then creates or renews that wallet's attestation. Refuses a credential older than the policy allows |
| `set_policy` | authority | Changes how long attestations last (1 to 365 days) and how fresh a credential must be (60 seconds to a day) |
| `revoke_attestation` | authority | Marks an attestation revoked and closes its SAS attestation |
| `reinstate_attestation` | authority | Lifts a revocation. The attestation comes back expired, so a fresh proof is needed |
| `set_issuer_key`, `set_sas_accounts`, `set_authority` | authority | Settings |

`verify_and_attest` takes only the proof, the nullifier, a dApp id and the
credential's issue time. The issuer key comes from the config and the wallet
from the transaction signer, never from the caller — which is what makes a
proof unusable by anyone but the wallet it was made for. The issue time is a
public input of the proof, so it only verifies if it is exactly what the
issuer signed.

## Re-checking

Two settings in `ProgramConfig`, both changed only by the authority:

- `validity_days` — how long an attestation lasts. The caller cannot choose
  it, and zero is refused: there is no permanent attestation.
- `credential_max_age_secs` — how old a credential may be when its proof is
  submitted. Older ones fail with `CredentialTooOld`; ones dated more than two
  minutes ahead fail with `CredentialFromFuture`.

Together these mean an expired attestation can only be renewed with a new
credential, and the backend only issues one after asking the identity provider
again.

## Accounts

- **`ProgramConfig`** (`["config"]`) — the issuer key, the SAS credential and
  schema, and the authority.
- **`NullifierRecord`** (`["nullifier", nullifier]`) — ties one identity to
  one wallet, permanently. The first wallet to prove an identity claims it;
  any other wallet is rejected.
- **`AttestationRecord`** (`["attestation", wallet, dapp_id]`) — what dApps
  read. Valid when it exists, is not revoked, and has not expired.

A dApp id of 32 zero bytes means a general-purpose attestation.

## The attestation service

Every result is mirrored into the Solana Attestation Service so SAS-aware
apps recognise an Althea-verified wallet without knowing these account
layouts. The program signs those calls as the address `["sas-authority"]`,
built by hand from the SAS interface definition rather than through a client
crate.

Two things must be true, or every attestation fails with SAS error 5
(`SignerNotAuthorized`):

1. the credential lists `["sas-authority"]` among its authorized signers;
2. the schema's layout is `[0, 13, 8]` — version `U8`, dapp_id `VecU8`,
   issued_at `I64` — matching `attestation_data` in `src/sas.rs`.

`sdk/scripts/setup-deployment.ts` sets both up and is safe to run again.

## Before mainnet

The default feature set includes `insecure-test-setup`, which allows a
verification key from a development trusted setup. After a proper ceremony,
build with `--no-default-features`.
