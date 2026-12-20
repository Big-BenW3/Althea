# sdk

Component responsibilities and function reference: [docs/components/sdk.md](../docs/components/sdk.md).

Testing: [test plan](../docs/TEST-PLAN.md). Configuration: [environment inventory](../docs/ENVIRONMENT.md).

The client library. It talks to the backend, makes the proof on the user's
device, sends it to the program, and answers the one question dApps care
about: is this wallet a verified adult?

```sh
pnpm install
pnpm test        # 69 tests: unit tests plus the full protocol against the real programs
pnpm run build
```

## Using it

```ts
import { createAlthea } from "@althea/sdk";
import { loadArtifacts } from "@althea/sdk/node"; // in Node; browsers pass URLs

const althea = createAlthea({
  backendUrl: "https://api.example.com",
  connection,
  artifacts: await loadArtifacts("./artifacts"),
  programId, // optional
});

const credential = await althea.verifyIdentity({ idType: "NIN", idNumber, dob });
const proof = await althea.generateProof(credential, wallet.publicKey);
await althea.submitProof(proof, wallet, { dappId: MY_PROGRAM_ID });
althea.wipeCredential(credential);
```

There is no `validityDays` option, on purpose. How long an attestation lasts is
a setting of the program, so the person submitting cannot pick their own.

Afterwards, checking is one account read — no proof, no backend, no fee:

```ts
const { verified, expiresAt, reason } = await althea.checkAttestation(wallet.publicKey, {
  dappId: MY_PROGRAM_ID,
  maxAgeDays: 30, // optional: ask again sooner than the protocol requires
});
```

When `verified` is false with `reason: "expired"`, send the user back through
`verifyIdentity`. That asks the identity provider again, and a credential from
the earlier check no longer works. `generateProof` and `submitProof` raise
`credential_too_old` if you try, before any fee is paid.

`wallet` is anything with `publicKey` and `signTransaction`, which every
wallet-adapter wallet already is.

Errors come back as `AltheaError` with a `code` worth branching on:
`identity_not_confirmed`, `not_eligible`, `rate_limited`, `wallet_mismatch`,
`identity_bound_to_another_wallet`, `attestation_revoked`, and others in
`src/errors.ts`. Each `message` is safe to show a user as written.

Everything underneath is exported too — instruction builders, address
derivations, account decoders, the proving functions — so an app that wants
to build its own transaction can.

In Node, proving starts worker threads that keep the process alive; call
`terminateProver()` when a script is done.

## Artifacts

`artifacts/` holds `althea.wasm`, `althea.zkey` and `verification_key.json`,
written by `circuit/scripts/export.sh`. A browser serves these as static
files and passes their URLs. The zkey is a few megabytes, so serve it with
caching.

## Tests

`test/encoding.test.ts` pins everything that must agree with the program
byte for byte: field encoding, the G2 coordinate swap in proof packing,
address derivation and instruction data.

`test/program.test.ts` runs the protocol end to end inside LiteSVM against
the **real compiled binaries** of both this project's program and the Solana
Attestation Service. It issues credentials with the backend's own issuer and
proves them with the real circuit, so a mistake in the on-chain verification
or in the hand-built SAS instruction bytes fails here rather than on devnet.
See `test/fixtures/README.md` for how to rebuild those binaries.

## Deployment setup

```sh
ALTHEA_RPC_URL=https://api.devnet.solana.com \
ALTHEA_BACKEND_URL=http://localhost:8080 \
ALTHEA_PROGRAM_ID=<your program id> \
ALTHEA_VALIDITY_DAYS=60 ALTHEA_CREDENTIAL_MAX_AGE_SECS=1800 \
pnpm run setup:devnet
```

Creates the SAS credential (authorizing the program's own address), creates
the schema, and initializes the program with the issuer key read from the
backend and the re-check policy. It skips anything already done and updates
the policy if it has changed, so it is safe to run again.

The account-reader regressions and HTTP-to-SAS flow are documented in
[the current execution report](../docs/TEST-RESULTS.md). Test files run serially.

Opt-in Dojah NIN/BVN integration: [sandbox report](../docs/DOJAH-SANDBOX.md). [Error guide](../docs/ERROR-GUIDE.md). Transaction confirmation errors are checked before returning success.
