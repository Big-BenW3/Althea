# Test fixtures

The two program binaries the end-to-end tests load into LiteSVM. They are
committed so `pnpm test` works on a fresh clone; both are reproducible.

**`althea.so`** — this repository's program.

```sh
cd ../../../anchor
NO_DNA=1 CARGO_BUILD_JOBS=2 anchor build --ignore-keys --no-idl
cp target/deploy/althea.so ../sdk/test/fixtures/
```

**`solana_attestation_service.so`** — the Solana Attestation Service, built
from its own source at commit `f90d08c3b6ffb85bbc9dfb7ba6c290b4ed423001`.

```sh
git clone https://github.com/solana-foundation/solana-attestation-service
cd solana-attestation-service && git checkout f90d08c3b6ffb85bbc9dfb7ba6c290b4ed423001
cargo-build-sbf build-sbf --manifest-path program/Cargo.toml
cp target/deploy/solana_attestation_service.so <here>
```

Rebuild `althea.so` whenever the program or the circuit changes, or the tests
will be checking a stale binary.

Current Althea fixture was refreshed from the local source build on2026-12-20. The SAS fixture was exercised but not independently rebuilt in that run. See ../../../docs/TEST-RESULTS.md for fingerprints and evidence limits.
