# Dojah sandbox end-to-end verification

Completed 2026-12-20T19:09:30.054Z.

**NIN and BVN both passed:** external Dojah sandbox -> backend credential -> SDK/circuit proof -> compiled Althea program -> SAS attestation -> SDK status read. All 14 recorded integration/error stages passed. The final integration made three Dojah requests, all HTTP 200; the deliberately wrong NIN date was then rejected by the backend with the expected identity-not-confirmed error.

## Boundary and credentials

The external provider was strictly https://sandbox.dojah.io, guarded against redirects to another origin. Requests used the owner's saved Dojah credentials, issuer key, and pepper without printing values. Only Dojah's documented synthetic NIN/BVN identities were submitted. No real personal identity details were used. Sandbox data is simulated; this is not government-database production verification.

All Solana execution stayed in LiteSVM against the compiled Althea and bundled SAS programs. A temporary local configuration was set to trust the actual backend issuer. Synthetic wallets paid only simulated fees. Existing devnet/mainnet configuration and the old Render deployment were not changed; no external Solana transaction was submitted.

The circuit witness generator was compiled from source in the previous local run and matches the SDK WASM byte-for-byte. The Althea fixture is the current-source build identified in the original test report. No Rust/circuit/proving-key change occurred in this pass. SAS binary provenance/IDL limits from the earlier report still apply.

## Checks and results

| Check | Result |
|---|---|
| NIN sandbox response, signed credential, proof, program/SAS, SDK reads | Passed |
| BVN sandbox response, signed credential, proof, program/SAS, SDK reads | Passed |
| Malformed identity, wrong DOB, disconnected/wrong wallet, expired credential errors | Passed |
| Backend tests |25 passed|
| Circuit tests |11 passed|
| SDK tests including program and complete local flow |69 passed|
| Total offline/local regression |105 passed, 0 failed, 0 skipped|
| Backend/SDK type checks and builds | Passed |

The SDK total contains 37 unit/reader/client-error cases, 31 program cases, and one mocked-provider full-flow case. The external Dojah sandbox runner is a separate opt-in integration, not counted again in 105.

## Errors fixed and regression evidence

Eight SDK regressions initially passed 3 and failed 5. They exposed false success on failed confirmation, unwrapped wallet-signing errors, and unreadable/missing backend responses. All eight now pass. Three new provider diagnostic tests initially failed and now pass.

- submitProof checks confirmation.value.err and maps known structured program errors to existing readable SDK codes. Unknown failures become transaction_failed, not a successful result.
- Signing rejection produces a wallet-specific transaction_failed message.
- Successful non-JSON/invalid-shaped responses, missing or malformed credentials, and malformed issuer keys fail with backend_unavailable and an understandable invalid-response message.
- Request validation explains the ID type,11-digit NIN/BVN, and ISO date requirement.
- Sanitized provider diagnostics distinguish authentication, permissions, balance, upstream outages, rate limits, timeout, and network failures. Public provider-failure responses remain generic; detailed safe guidance is for backend operators. Neither layer logs raw identity URLs or secret headers.

Before/after logs are retained next to this report. See [the error guide](ERROR-GUIDE.md) for the error codes and actions.

## Reproduce deliberately

Inside the Linux development container, with the full monorepo and dependencies/artifacts prepared:

```sh
ALTHEA_DOJAH_SANDBOX_TEST=1 pnpm --filter @althea/sdk test:dojah-sandbox
```

The explicit opt-in is required. The script loads backend/.env, forces the sandbox origin, makes a small number of external requests, and keeps all program execution local. Default pnpm test does not call Dojah. backend/.env remains ignored by Git.

## Official references

- [Sandbox test data](https://docs.dojah.io/api-reference/get-started/sandbox-test-data)
- [NIN request/response](https://docs.dojah.io/api-reference/individual-verification/nigeria/lookup-nin)
- [BVN validation](https://docs.dojah.io/api-reference/individual-verification/nigeria/validate-bvn)
- [Authentication](https://docs.dojah.io/api-reference/get-started/authentication)

Production provider verification, an actual devnet wallet/RPC deployment flow, external package/browser consumption, and stricter account-owner/schema checks remain separate release checks. No deployment or publication was performed.
