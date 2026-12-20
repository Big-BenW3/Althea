# Circuit — proof statement and artifacts

## Responsibility and boundary

AltheaIdentity defines the statement proved by the client: accepted identity type, adult age, issuer signature over the credential and issue time, document-derived nullifier, and wallet public-input binding. The circuit does not contact Dojah or read a live clock. It does not by itself decide whether an issuedAt is still recent; the Solana program supplies that time policy.

## Signals

| Visibility | Signals |
|---|---|
| Private | idHash, idType, age, sigR8x, sigR8y, sigS |
| Public input | issuerAx, issuerAy, walletHi, walletLo, issuedAt |
| Public output | nullifier |

Public-signal order is nullifier, issuerAx, issuerAy, walletHi, walletLo, issuedAt. The SDK and Rust verifier must use the same ordering and byte interpretation.

## Template and script operations

| Entry point | Responsibility |
|---|---|
| circuits/althea.circom: AltheaIdentity | Compose type/age constraints, issuer-signature checking, nullifier derivation, wallet public-input constraints |
| component main | Declare the public inputs and instantiate the template |
| package script compile | Run installed circom2 to write R1CS, WASM, and symbol outputs into build/; the destination directory must exist |
| scripts/setup.sh: compilation stage | Create build/ and compile the current source |
| scripts/setup.sh: development setup stages | Prepare development parameters, circuit-specific proving key, and verification key |
| scripts/export.sh | Check required build outputs, copy matching artifacts into the SDK/program, record proving-key digest |

The existing setup is explicitly development-only. Running setup regenerates proving artifacts; it is not necessary for converting the repository to a workspace or for ordinary documentation changes.

## Artifact consumers

| Artifact | Consumer |
|---|---|
| althea.wasm | SDK/snarkjs witness generation on the user's device |
| althea.zkey | SDK/snarkjs proof generation |
| verification_key.json | SDK local verification and Anchor build.rs |
| althea.zkey.sha256 | Program build provenance record |

The shipped SDK proving artifacts are public proving resources, not the issuer signing secret or identity pepper. Keep them matched to the verifier build.

## Tests

Current source: circuit/test/circuit.test.mjs, **11 declared cases**, with synthetic issuer inputs and no deployment .env. It expects build/althea_js/althea.wasm, build/althea.zkey, and build/verification_key.json.

The test plan first compiles the current circuit in Linux and reuses copies of the existing SDK proving/verification files in build/. This checks compatibility without replacing the shipped artifacts or performing a new setup.

[Policies](../POLICIES.md) · [Test plan](../TEST-PLAN.md)

## Compiler entry point under pnpm

scripts/compile.mjs starts the same installed compiler from the monorepo root so WASI can follow workspace-local pnpm links. Both pnpm circuit:compile and the compile step in setup.sh use it. This changes filesystem lookup, not circuit constraints.
