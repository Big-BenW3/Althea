> Latest execution:105local cases passed; real Dojah sandbox NIN/BVN integration also passed. See [the sandbox report](DOJAH-SANDBOX.md). Earlier baseline counts below are historical.

# Verification plan for the pnpm monorepo

**Status: local baseline completed.** [Execution report](TEST-RESULTS.md):94passed,0failed,0skipped, including seven added regressions/flow cases. Establish the existing baseline first, then add targeted regression cases for observed failures and real coverage gaps. All Solana/Anchor work and program integration tests run inside the intended Linux container with the whole repository mounted. Prefer the same environment for the other suites.

## Original baseline inventory (before seven additions)

Counts are declared it(...) cases read from source, not fresh pass results.

| Logical track | Existing source | Declared cases | Existing command |
|---|---|---:|---|
| Backend | backend/test/backend.test.ts |22| pnpm test:backend |
| Circuit | circuit/test/circuit.test.mjs |11| pnpm test:circuit |
| Solana program / SAS integration | sdk/test/program.test.ts and harness.ts |31| pnpm --filter @althea/sdk exec tsx --test test/program.test.ts |
| SDK serialization/address/unit track | sdk/test/encoding.test.ts |23| pnpm --filter @althea/sdk exec tsx --test test/encoding.test.ts |

Total: **87 declared cases**. pnpm test:sdk runs both SDK files (54cases), so the31program cases must not be counted again as an additional independent Anchor suite.

anchor/tests is empty; the inspected Rust modules have no #[test] functions; Anchor.toml has no configured test script. The current program behavior coverage is the LiteSVM suite. A bare anchor test or a zero-test cargo result does not establish an independent passing Anchor suite.

## Phase1 — preserve and prepare

- [ ] Record Git status and file fingerprints before changing fixtures or generated artifacts. Keep the existing circuit/SAS/program artifacts and original npm-lock references available for comparison.
- [ ] Mount the entire repository in the intended reusable Linux container. Keep host and Linux node_modules separate. Record Node, pnpm, Rust, Anchor, Agave/Solana, and SBF tool versions. Align pnpm with packageManager=pnpm@10.33.0.
- [ ] Install pnpm install --frozen-lockfile. Review build/native-addon requirements deliberately rather than globally enabling arbitrary dependency scripts. Investigate the known ws/utf-8-validate peer warning and LiteSVM platform support.
- [ ] Run work serially to fit the local machine's memory. Do not use real NIN/BVN data, live issuer secrets, an admin wallet, or provider credentials for the local baseline.

## Phase2 — TypeScript and backend baseline

Commands, planned inside the Linux workspace:

```sh
pnpm typecheck
pnpm build
pnpm test:backend
```

- [ ] Save actual compiler/test results. Treat every failure as evidence to classify before changing dependencies or protocol behavior.
- [ ] Confirm the backend's22existing cases execute without .env or a live provider.

## Phase3 — circuit baseline without a new trusted setup

The current circuit test reads build/ files. Compile current source, then copy the existing shipped proving and verification files into the test build directory. Do not run setup/export as a migration shortcut.

```sh
mkdir -p circuit/build
pnpm circuit:compile
cp sdk/artifacts/althea.zkey circuit/build/althea.zkey
cp sdk/artifacts/verification_key.json circuit/build/verification_key.json
pnpm test:circuit
```

- [ ] Confirm the fresh witness generator works with the existing proving/verification artifacts in all11existing cases.
- [ ] If it fails, investigate source/compiler/artifact compatibility before regenerating keys. Keep the shipped SDK/program artifacts unchanged during diagnosis.

## Phase4 — current-source program build and SAS fixture provenance

```sh
cd anchor
NO_DNA=1 CARGO_BUILD_JOBS=2 anchor build
cd ..
```

- [ ] Build the actual current Rust source with the documented development feature/toolchain. This build is not a deployment. Do not run anchor keys sync merely to get tests passing or silently change the program ID.
- [ ] Record the produced ELF fingerprint and compare it with the existing SDK fixture. After confirming the intended binary/program ID, deliberately refresh sdk/test/fixtures/althea.so from anchor/target/deploy/althea.so. Keep the prior fixture fingerprint available.
- [ ] Verify or reproduce the SAS fixture from its documented source revision f90d08c, resolve that to an immutable full revision, record tool versions, and check the instruction/account layout expected by the hand-written CPI/SDK serializers.
- [ ] Distinguish tests against an old bundled fixture from tests against the freshly built program.

## Phase5 — program and SDK suites

```sh
pnpm --filter @althea/sdk exec tsx --test test/encoding.test.ts
pnpm --filter @althea/sdk exec tsx --test test/program.test.ts
pnpm test:sdk
```

- [ ] Confirm initialization, issuer/policy settings, valid proof admission, identity-wallet binding, per-dApp records, renewal/expiry, revocation/reinstatement, issuer rotation, and SAS creation/closure.
- [ ] Keep the program scenarios serialized: the current harness mutates shared deployment state and clock. New cases must restore state or use an isolated deployment so they do not depend on unrelated test ordering.
- [ ] Record actual compute-unit measurements and errors rather than copying README claims.

## Phase6 — add tests where coverage is missing

Add a failing regression case for a reproduced bug before its fix. Avoid duplicating existing cases merely to increase counts. Candidate additions:

| Area | Targeted cases |
|---|---|
| Backend provider handling | Fetch rejection/timeout, non-JSON response, malformed entities, malformed BVN flags; verify generic errors do not include submitted identity details |
| Backend configuration | Port/rate/proxy bounds, CORS normalization, required-secret validation, production mock rejection under explicit env objects |
| Circuit | Positive upper-age boundary and source/artifact round-trip cases not already covered; retain current accepted/rejected input contract |
| Program time policy | Exact120-second future tolerance and next second, freshness boundary neighbors, expiry-at-now, acceptance-time versus signed-check-time semantics |
| Program administration | Authority transfer, issuer/SAS account updates, record behavior under policy changes |
| SAS integration | Expected credential/schema/signer identity, failed CPI leaves no partially accepted Althea state, creation/renewal/revocation/reinstatement consistency |
| Rust helpers | Small host-side tests for check_policy and state.is_valid if they add coverage; do not replace runtime/LiteSVM tests with these |
| SDK high-level client | Mock HTTP/RPC/wallet success and failures, malformed responses, missing config, wrong owner/layout/schema, issuer/wallet mismatch, expired/revoked status |
| SDK submission | Confirmation response value.err handling, RPC exceptions, signing rejection, stable error mapping; avoid false success reporting |
| SDK time behavior | Client30-second admission margin versus program window, device/cluster clock differences, maxAgeDays boundaries |
| Full local flow | Mock-provider HTTP issuance through SDK verifyIdentity, local proof, freshly built program verification, SAS mirror read, expiry and renewal |

Some listed cases may expose missing behavior and require implementation changes. Record them as failing/pending until the code is fixed; do not label planned tests as passed. This plan concerns functional correctness and interoperability, not new cryptanalytic research.

## Phase7 — repeat the complete local gate

- [ ] Run the affected suites after each meaningful fix; once stable, run pnpm test serially from the root after circuit/fixture preparation.
- [ ] Report backend, circuit, program, and SDK-unit results separately, with failures/skips and the exact artifact/tool versions.
- [ ] Update documented test counts and old privacy wording/test titles only from the actual behavior.

## Phase8 — optional live/provider and release checks

- [ ] Restore live configuration separately using [the environment inventory](ENVIRONMENT.md). Missing old secrets are not a reason to substitute production data into local tests.
- [ ] Use provider-approved sandbox data to check the real Dojah contract. No actual personal identity data should be entered into test logs.
- [ ] Plan/simulate devnet deployment/admin transactions and obtain the owner's approval for real signing/submission. Do not run the deployment setup script as part of local-suite preparation.
- [ ] Verify a fresh Node consumer and browser/wallet consumer, then build and inspect a local package archive. Confirm JS, types, exports, artifacts, name/version, and license before publishing.

## Completion evidence

A verified local baseline means all intended tests actually executed and passed against the identified current-source build, expected skips are explicit, and no fixture mismatch is hidden. Provider/devnet tests and package publication are separate milestones; passing local tests alone does not establish production deployment or a security audit.

[Component map](components/README.md) · [Policies](POLICIES.md) · [Environment](ENVIRONMENT.md)
