# Error guide

The SDK throws AltheaError with code and message. Show the message to the user and use the code for UI behavior. details can contain diagnostic data; do not automatically publish it or log submitted identities/credentials. Provider causes below are safe backend-operator messages, not raw upstream bodies.

| SDK/API condition | Code / behavior | User action |
|---|---|---|
| Missing/malformed ID fields | API invalid_request -> SDK invalid_input | Check NIN/BVN type,11-digit number, and DOB in YYYY-MM-DD |
| Unknown identity or DOB mismatch | identity_not_confirmed | Check details; the API deliberately does not reveal which field matched |
| Under 18 | not_eligible | Applicant does not meet the current age rule |
| Backend/network/provider unavailable | backend_unavailable | Retry later or contact support; operators check the safe provider cause |
| Backend returns invalid JSON/schema | backend_unavailable, invalid-response message | Contact support if retry does not resolve it |
| Local/API rate limiting | rate_limited | Wait before retrying |
| Wallet not connected | wallet_mismatch, connect-wallet message | Connect a wallet |
| Proof belongs to another wallet | wallet_mismatch, different-wallet message | Generate a proof for the connected wallet |
| Credential issuer differs from program | issuer_mismatch | Operator must align issuer/configuration; do not blindly rotate keys |
| Credential outside freshness window | credential_too_old | Verify identity again before proving/submitting |
| User rejects signing / wallet cannot sign | transaction_failed, wallet-signing message | Retry in the wallet if intended |
| Program custom error returned during confirmation | Corresponding existing SDK program error | Follow its message; no success is returned |
| Other failed confirmation | transaction_failed | Retry with a new transaction; inspect safe diagnostics if persistent |

## Provider operator diagnostics

| Condition | What the backend diagnostic explains |
|---|---|
|401|Check AppId, raw secret header, and the selected sandbox/live environment|
|403|Check app permissions for the verification endpoint|
|402|Check account balance/billing; contact Dojah for an unexpected sandbox billing error|
|424|Identity source unavailable; retry shortly|
|429|Rate limit reached; wait before retrying|
|5xx / other failure|HTTP status and retry/status-page guidance|
|Timeout|Request timed out; retry shortly|
|Network error|Check connectivity and retry; underlying identity URL is discarded|

External sandbox checks exercised valid NIN/BVN and a wrong NIN DOB. Authentication/outage/rate-limit/timeout/confirmation failures were tested with deterministic stubs, not induced against Dojah's service or a public Solana cluster.

The sandbox's fixed responses do not establish production fraud resistance or identity liveness. See [the sandbox report](DOJAH-SANDBOX.md) for the execution boundary.
