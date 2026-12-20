> Latest execution:105cases plus external NIN/BVN sandbox integration passed. See [the current report](DOJAH-SANDBOX.md).

> Subsequent environment update: configuration is complete and94tests passed again. See [the follow-up report](ENV-RERUN.md). Missing-variable statements below describe the earlier run.

# Althea local container verification — 2026-12-20

**Passed: 94 tests, zero failures, zero skips.** The final root pnpm test run completed in 2.8 minutes. Backend/SDK type checks and builds also passed after the fixes.

| Track | Passed |
|---|---:|
| Backend |22|
| Circuit |11|
| SDK encoding and account readers |29|
| Current-source Anchor program / SAS integration |31|
| HTTP-to-SAS local flow |1|
| Total |94|

The SDK command includes 61 of these cases; its 31 program cases are not a separate additional Anchor suite. The original 87 cases passed, and seven new cases cover an actual SDK defect and the full local flow.

## Environment and resource observations

Everything ran inside solana-dev-85cbcdd852 with the entire monorepo mounted and separate Linux dependency/build volumes. Node24.24.0, pnpm10.33.0, Anchor1.2.2, Agave/Solana4.1.2, host Rust1.100.1, SBF platform-tools v1.57, SBPF v3. Runtime versions are recorded from the container, not inferred from the host.

The container memory limit was 3.758GiB. The highest recorded memory sample was **1.58GiB**; the highest CPU sample was **488%** across four available logical CPUs. Sampling can miss brief peaks. Use two Rust jobs and serial workspace/test files on this machine. Proof generation used short CPU bursts; no out-of-memory failure occurred.

The slow part was first-use preparation: a roughly507MiB SBF toolchain archive, extraction, dependency downloads, and cold Rust compilation. The later cached program build reported0.88seconds in Cargo (CLI overhead excluded); that is not a clean rebuild benchmark. Dependency and compiler caches remain available.

## Source build and artifact evidence

Program build: NO_DNA=1 CARGO_BUILD_JOBS=2 anchor build --ignore-keys --no-idl, exit0. The container's existing local deployment keypair address differs from declare_id; --ignore-keys preserved the intended source program ID. No keys sync or deployment was performed.

The new SDK Althea fixture was copied from that current-source build. Its SHA256 is 3dd1a09fa31a1a41903a6f65ef4d6cb370970dd8f24bc20b7a123c6da015d09c. The previous fixture was preserved in the task's work directory and its fingerprint is in baseline-artifacts.json.

Fresh circuit WASM is byte-for-byte identical to the SDK WASM: true. Existing proving and verification keys were preserved; no setup/export/key regeneration occurred. Current-source program Rust is unchanged. Cargo.lock unchanged: true; pnpm-lock.yaml unchanged: true.

SAS uses the bundled fixture with SHA256 d391435b500a781935b26d8bf8a7ecab82b586a930de1f588d3b5b19233eecac. Its documented revision resolves to f90d08c3b6ffb85bbc9dfb7ba6c290b4ed423001. It was exercised by the integration tests but not independently rebuilt during this run. Resolving a revision does not prove binary reproducibility.

IDL generation was deliberately excluded from the final successful build because the existing SDK uses handwritten bindings. IDL generation remains unvalidated by this run.

## Changes made

- Fixed the pnpm/WASI circuit include lookup by invoking the existing Circom compiler from the monorepo root. Added scripts/compile.mjs and reused it from setup.sh. Circuit constraints were unchanged.
- Added an explicit Express return type to createApp so importing the backend into cross-component tests has a portable inferred interface under pnpm.
- Fixed SDK Reader.u32/i64 to respect a view's byteOffset and byteLength. Buffer.slice retains a view of its backing allocation; the old DataView construction read unrelated bytes, corrupting policies/timestamps/counters or rejecting SAS records.
- Added six account-reader regressions. All six failed before the fix and passed afterward, for both RPC Buffer and Uint8Array views.
- Added one complete local flow test. It initially failed on the SDK SAS read, then passed after the reader fix.
- Serialized SDK test files to limit concurrent proving work. Refreshed only the Althea fixture from current source.

## Flow actually exercised

A real local Express listener with MockProvider issues a synthetic credential through SDK verifyIdentity. The SDK generates a proof with the fresh circuit WASM, builds and signs transaction bytes with a synthetic test wallet, and a local RPC adapter executes those bytes in LiteSVM against the compiled Althea and SAS programs. SDK Althea/SAS status reads consume Buffer-shaped account data.

The flow checks unknown-identity rejection, missing records, successful issuance/verification, expiry at the lifetime boundary, rejection of an old credential, fresh issuance and renewal, revocation and SAS closure, reinstatement, and re-verification using a credential that is still within its freshness window. The adapter substitutes RPC transport; it does not test a live RPC node, wallet extension, or Dojah endpoint.

## Remaining boundaries

- backend/.env.env was renamed to backend/.env without changing its contents; Git ignores it. Dojah app ID/secret key are present. ISSUER_PRIVATE_KEY and ID_HASH_PEPPER are missing. Recover original values before resuming issuance for existing identities; the local tests use isolated synthetic values.
- No secret values were printed. No live Dojah identity check, devnet/mainnet transaction, package publication, hosting change, or old-Ubuntu comparison occurred.
- External Node/browser package consumers, SDK confirmation value.err handling, stricter account owner/schema/identity validation, independent SAS fixture rebuild, release metadata/license/CI, and production setup requirements remain release gates. Passing local tests does not close those gates.

Machine-readable results and artifact fingerprints are in results.json; full output is in all.log; resource observations are in resources.log. Preserved before-fix logs document the reproduced failures.
