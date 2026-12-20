# Althea

Monorepo workspace layout and root tasks: [MONOREPO.md](./MONOREPO.md). Component responsibilities: [ARCHITECTURE.md](./ARCHITECTURE.md). Release work: [RELEASE-READINESS.md](./RELEASE-READINESS.md).

Zero-knowledge identity verification on Solana. A Nigerian verifies a NIN or
BVN once, and from then on proves to any app that they are a verified adult
without revealing their name, their identity number, their date of birth, or
even their age.

The backend processes identity details with the provider but does not implement a database for them. The proof hides the raw identity number, date of birth, age, and credential signature. Solana still exposes the submitting wallet, identity nullifier, issuer public key, credential-check time, and attestation metadata. This provides selective disclosure, not complete transaction anonymity.

```
     user's device                    Althea backend              Solana
┌────────────────────┐          ┌─────────────────────┐    ┌──────────────────┐
│ NIN/BVN + date of  │─────────▶│ confirms with Dojah │    │                  │
│ birth, typed once  │          │ signs a credential  │    │                  │
│                    │◀─────────│ (keeps nothing)     │    │                  │
│ credential         │          └─────────────────────┘    │                  │
│      │             │                                     │                  │
│      ▼             │          proof + nullifier          │  Althea program  │
│ Groth16 proof,     │────────────────────────────────────▶│  verifies proof  │
│ made in the browser│                                     │  writes record   │
└────────────────────┘                                     │        │         │
                                                           │        ▼         │
   any dApp: one account read ────────────────────────────▶│ attestation +    │
   "is this wallet a verified adult?"                      │ SAS attestation  │
                                                           └──────────────────┘
```

## Component documentation and verification

- [Component responsibilities and function reference](docs/components/README.md)
- [Credential freshness and attestation expiry](docs/POLICIES.md)
- [Test plan and current suite inventory](docs/TEST-PLAN.md)
- [Environment variables and recovery](docs/ENVIRONMENT.md)

## What each part does

| Folder | What it is | Built with |
|---|---|---|
| `circuit/` | The zero-knowledge circuit: proves a credential is validly signed and its holder is 18+ | Circom 2.1.6, snarkjs 0.7.6 (Groth16, BN254) |
| `backend/` | Confirms an identity with the provider and signs a credential. Stores nothing | TypeScript, Express 5, EdDSA over BabyJubJub |
| `anchor/` | The Solana program: verifies proofs on-chain, records attestations, mirrors them to the Solana Attestation Service | Rust, Anchor 1.2.2, `groth16-solana` 0.3.1 |
| `sdk/` | The client library an app uses: verify, prove, submit, check | TypeScript, `@solana/web3.js` |

## How the privacy works

**The circuit** (`circuit/circuits/althea.circom`, ~9,400 constraints) takes
private inputs for the identity hash, identity type, age, and issuer signature. Its public inputs are the issuer public-key coordinates, the wallet address split into two halves, and the signed issue time. The nullifier is its public output. It proves, all as hard constraints:

1. the identity type is NIN or BVN;
2. the age is at least 18;
3. the issuer signed exactly this identity hash, type and age;
4. and it outputs `nullifier = Poseidon("ALTN", idHash)`.

There is no "valid" output flag to misread: a false statement produces no
proof at all.

**Fresh credentials and attestation expiry are separate policies.**
The issuer signs the provider-check timestamp. The program accepts credentials
within the configured freshness window (30 minutes by default, with a
120-second future tolerance). A credential can be reused while still fresh;
renewal does not itself force another provider request. Newly accepted
attestations expire after the configured lifetime (60 days by default),
measured from acceptance. See [the policy guide](docs/POLICIES.md) for
revocation, reinstatement, rotation, and SDK timing behavior.

**The identity hash** is `Poseidon(idNumber, idType, pepper)`, where the
pepper is a 32-byte secret only the backend holds. This matters more than it
looks. An NIN is 11 digits, so without a pepper anyone could hash all hundred
billion possibilities and match them against the nullifiers on-chain,
unmasking every user. With it, that search needs a secret the attacker does
not have.

**The proof is bound to one wallet.** The wallet address is a public input, so
a proof is useless to anyone else — someone who copies a proof out of a
transaction cannot replay it from their own wallet. The program takes the
wallet from the transaction signer, never from the caller.

**One identity, one wallet, forever.** The first wallet to prove an identity
claims a record derived from the nullifier. Any other wallet proving the same
identity is rejected, which is what makes Althea usable for one-person-one-vote
or airdrop fairness.

## What a dApp actually does

```ts
import { createAlthea } from "@althea/sdk";

const althea = createAlthea({ backendUrl, connection, artifacts });

// Once per user:
const credential = await althea.verifyIdentity({ idType: "NIN", idNumber, dob });
const proof = await althea.generateProof(credential, wallet.publicKey);
await althea.submitProof(proof, wallet, { dappId: MY_PROGRAM_ID });
althea.wipeCredential(credential);

// Every time after that — one account read, no proof, no backend:
const { verified } = await althea.checkAttestation(wallet.publicKey, { dappId: MY_PROGRAM_ID });

// After the attestation expires, the user goes through verifyIdentity again.
// That asks the identity provider again; an old credential no longer works.
```

Attestations are addressed by wallet and dApp ID. This separates application records; those records remain public on Solana. Passing no `dappId` writes a general-purpose attestation.

## Running it

Use pnpm 10.33.0 and install once at the repository root. Run Solana,
Anchor, circuit, and integration work inside the Linux container with the
entire monorepo mounted. Follow the [staged test plan](docs/TEST-PLAN.md)
for dependency installation, circuit preparation, current-source program
builds, fixture checks, and suite commands. No tests or deployments were
executed during this documentation pass.

Do not regenerate proving keys, synchronize program IDs, or deploy merely
to establish the existing baseline. Recover live settings separately using
the [environment inventory](docs/ENVIRONMENT.md).

## Verified local test coverage

The Linux container run passed **105 tests**: 25 backend, 11 circuit,
37 SDK unit/account-reader/client-error cases, 31 current-source program/SAS cases,
and one complete local HTTP-to-SAS flow. Type checks and builds passed.
See [the execution report](docs/TEST-RESULTS.md) for artifacts, fixes,
resource measurements, and live/release checks that remain pending.

## Known limitations

These are design trade-offs, not bugs, and they belong in any honest write-up
of the protocol:

- **A NIN and a BVN give the same person two different nullifiers.** Someone
  with both can verify two wallets. Preventing it would need the provider to
  link the two, which Dojah does not offer.
- **There is no liveness check.** Anyone who knows a person's NIN and date of
  birth can verify as them. Adding a selfie or liveness step is a provider
  feature, not a protocol change.
- **A re-check tells you the identity is still confirmed, not that the person
  is in good standing.** Dojah's NIN and BVN lookups return identity records,
  not criminal or fraud status. A re-check catches an identity the provider
  no longer confirms, and a person who has aged; it does not catch someone
  who has been convicted. For that, the authority can revoke an attestation
  directly, and a different provider check could be added to the backend.
- **Each attestation publicly records when the person was last confirmed.**
  It says nothing else about them.
- **The development trusted setup is not secure.** `circuit/scripts/setup.sh`
  generates its own randomness, so whoever runs it could forge proofs. Mainnet
  needs a multi-party ceremony, and the program must then be built with
  `--no-default-features` to drop the `insecure-test-setup` feature.
- **The pepper can never change.** A new pepper gives everyone a new
  nullifier, which would let them verify a second wallet. Back it up as
  carefully as the issuer key.
- **Rotating the issuer key invalidates every credential** signed by the old
  one. Existing attestations stay valid; users who verify again need a new
  credential.
- **`wipeCredential` is housekeeping, not a guarantee.** JavaScript strings
  are immutable, so the original values stay in memory until the garbage
  collector reclaims them.
- **The backend is trusted** for what it attests to. It cannot see the proofs
  users make, and it stores nothing, but it decides whose identity was
  confirmed.

## Things to check before mainnet

1. Run a proper trusted-setup ceremony and rebuild the program without the
   `insecure-test-setup` feature.
2. Hand the program's upgrade authority and config authority to a multisig.
3. Hold the issuer key and pepper in a KMS, not in environment variables.
4. Have the circuit and the program audited; the privacy claims rest on them.
5. Decide the revocation policy — who may revoke, and on what grounds.

The external [Dojah sandbox integration](docs/DOJAH-SANDBOX.md) also passed for NIN and BVN. See [the error guide](docs/ERROR-GUIDE.md) for application and operator messages.
