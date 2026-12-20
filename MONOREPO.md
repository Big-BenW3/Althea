# Althea pnpm monorepo

All four components retain their original locations. Application source and existing circuit/program artifacts were preserved during the package-manager migration.

| Directory | Responsibility | Toolchain |
|---|---|---|
| backend/ | Identity-provider checks and credential issuance | Node / TypeScript |
| circuit/ | Circuit compilation and matching proof artifacts | Circom / snarkjs / Bash |
| anchor/ | Proof verification, policy, state, and SAS CPI | Rust / Anchor / Agave |
| sdk/ | Application API, device-side proving, transactions, account readers | TypeScript / snarkjs / LiteSVM |

## Workspace

The package manager is pinned to **pnpm 10.33.0** in package.json. pnpm-workspace.yaml declares backend, circuit, and sdk; anchor remains its own Cargo workspace. The root pnpm-lock.yaml is canonical. The original package-lock.json files remain on disk as migration references and are ignored by Git. Cargo.lock is unchanged.

The pnpm lock was imported from the three original npm locks using a temporary combined npm workspace lock outside this repository. All 24 direct dependency versions were retained; the imported lock introduced no package versions absent from those original locks. An offline, frozen, lockfile-only validation passed. Workspace peer resolution is not guaranteed to produce an identical dependency graph; functional verification is still required. One warning remains: ws@7.5.13 expects utf-8-validate@^5.0.2 while its resolved peer is 6.0.6.

## Tasks

After mounting the entire repository in the Linux development container, install with pnpm install --frozen-lockfile. No package installation was performed in the source folder during migration. The root tasks are:

| Task | Scope |
|---|---|
| pnpm dev | Backend development server |
| pnpm build | Existing backend and SDK builds, serially |
| pnpm typecheck | Existing backend and SDK type checks, serially |
| pnpm test | Existing workspace tests, serially |
| pnpm test:backend | Backend tests |
| pnpm test:circuit | Circuit tests |
| pnpm test:sdk | SDK/program integration tests |
| pnpm circuit:compile | Compile circuit |
| pnpm circuit:setup | Existing development setup, deliberately regenerates keys |
| pnpm circuit:export | Synchronize circuit artifacts to SDK and program |

Circuit tests require their generated build artifacts. The SDK tests load checked-in compiled fixtures; rebuild the Althea fixture from current source before relying on those tests for a release. Circuit setup/export is an intentional artifact regeneration operation, not a prerequisite for merely rearranging the repository.

The backend and SDK retain their existing TypeScript versions (7.0.2 and 5.9.3 respectively). No application logic, circuit constraints, program ID, account seeds, verification keys, or compiled program fixtures were changed. The circuit setup script now invokes installed tools through pnpm exec instead of npx.

## Container and Git

The entire repository is to be mounted in the reusable Linux environment. All Solana/Anchor commands and program integration tests belong there. The removed .devcontainer folder remains absent; this conversion does not start or alter containers.

Git remains initialized on main with no commits, staged files, or remote added by this work. Nothing has been published to GitHub or npm.
