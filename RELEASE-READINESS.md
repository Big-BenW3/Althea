# Release readiness

**Local baseline verified; release verification remains incomplete.** See [the execution report](docs/TEST-RESULTS.md) for 105 passing cases, tool versions, artifact fingerprints, resource measurements, and reproduced/fixed failures.

## Completed

- pnpm10.33.0 frozen installation in the reusable Linux container.
- Backend and SDK type checks/builds; current circuit compilation; current-source Anchor SBF build and refreshed Althea fixture.
- Original 87 tests plus account-reader, flow, client-error, and provider-error regressions: 105 passed, 0 failed, 0 skipped. External NIN/BVN sandbox integration also passed; see [the sandbox report](docs/DOJAH-SANDBOX.md).
- Fresh circuit/SDK WASM equality; unchanged proving and verification keys; preserved source program ID and Rust implementation.
- Resolved the documented SAS revision to f90d08c3b6ffb85bbc9dfb7ba6c290b4ed423001; exercised the existing SAS binary locally.

## Remaining release gates

1. Local backend configuration is now complete and startup checks pass: the legacy issuer variable was renamed and a fresh pepper was generated. Confirm the issuer against the intended on-chain configuration and decide identity continuity for any previous deployment before live issuance. See [the environment follow-up](docs/ENV-RERUN.md).
2. Dojah sandbox NIN/BVN contracts are verified end to end. Production verification and a separately reviewed/authorized devnet RPC/wallet setup remain unvalidated; no external Solana transaction was submitted.
3. Confirmation value.err handling, wallet-signing errors, and malformed backend responses are now fixed/tested. Strengthen account owner/schema/identity validation as appropriate; that separate review item remains.
4. Verify external Node and browser/wallet consumers, then inspect/install a local package archive. dist/index.js and types now exist, but a passing source build does not verify the published package contents.
5. Independently reproduce the SAS fixture if binary/source reproducibility is required; IDL generation was not validated in this run. Native LiteSVM worked; optional ignored dependency build scripts and the existing ws peer-version warning remain documented.
6. Harmonize deployment-script backend8080 versus server3001 defaults and remaining stale privacy/freshness wording in source comments.
7. Add an owner-selected LICENSE (SDK declares MIT), CI, repository/package metadata, contributor/security guidance, changelog/version plan, and a clean first commit. No Git push or commit was made by this test pass.
8. Address production ceremony/key-handling requirements; current program defaults retain insecure-test-setup. Functional tests do not establish mainnet readiness or a security audit.
9. Confirm npm scope/name/version/account rights and GitHub destination before a deliberate publication step. Nothing was published, deployed, or unpublished.

The older Ubuntu copy remains unexamined. [Environment inventory](docs/ENVIRONMENT.md) · [Component map](docs/components/README.md) · [Test plan](docs/TEST-PLAN.md).
