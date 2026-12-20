# Backend — identity issuer

## Responsibility and boundary

The Express backend confirms a claimed Nigerian identity through the selected provider, derives the signed credential fields, and issues a credential for device-side proving. It processes raw identity details during a request; it does not generate the user's Groth16 proof or write Solana attestations. No identity database is implemented. Provider/infrastructure retention is outside this code's guarantee.

## Entry points and functions

| File / function | Current responsibility |
|---|---|
| src/server.ts: main | Load configuration, build issuer/provider/app, start the HTTP listener |
| src/config.ts: required | Reject missing nonempty configuration values |
| src/config.ts: hex32 | Validate a 64-character hexadecimal secret and decode it |
| src/config.ts: loadConfig | Read defaults, validate ranges, select provider, refuse production mock mode |
| src/app.ts: createApp | Compose middleware, HTTP endpoints, validation, provider calls, issuance, and error responses |
| src/validation.ts: validateVerifyRequest | Validate request shape, supported ID type, 11-digit string, and real past DOB |
| src/dates.ts: isRealDate | Check that calendar components form a valid date |
| src/dates.ts: normaliseDate | Convert supported provider dates to YYYY-MM-DD |
| src/dates.ts: ageInYears | Calculate completed years using UTC calendar dates |
| src/crypto.ts: Issuer.create | Initialize circomlibjs engines, derive issuer public key and pepper field |
| src/crypto.ts: Issuer.hash | Internal Poseidon helper |
| src/crypto.ts: Issuer.hashId | Derive the document identity hash from number, type, and issuer-held pepper |
| src/crypto.ts: Issuer.issue | Validate age/time, sign the circuit's credential message, return credential JSON |
| src/providers/dojah.ts: DojahProvider.confirm | Dispatch to NIN or BVN provider flow |
| DojahProvider.confirmNin | Look up the NIN and compare the returned DOB with the claim |
| DojahProvider.confirmBvn | Require an explicit DOB match from the BVN response |
| DojahProvider.get | Send provider request, apply timeout, normalize HTTP/response failures without forwarding identity-bearing URLs into errors |
| src/providers/mock.ts: MockProvider.confirm | Deterministic development responses; no network |
| scripts/generate-keys.ts | Existing manual helper that prints a new issuer key/pepper and public key; not a recovery tool and not executed by tests |

## HTTP contract

| Endpoint | Purpose |
|---|---|
| GET /health | Liveness and configured provider name |
| GET /api/issuer | Credential version and issuer public-key coordinates |
| POST /api/verify | Validate idType/idNumber/dob, confirm with provider, reject ineligible age, return credential |

The credential contains version, idHash, idType, age, issuedAt, signature, and issuer public key. It excludes the raw ID number and DOB. The backend stamps issuedAt after the provider answers. On-chain freshness is enforced by the program, not by the provider endpoint.

The API has small JSON-body limits, rate limiting, Helmet, configurable CORS/proxy behavior, and generic failures. NIN-not-found and DOB-mismatch intentionally share the client-facing response.

## Tests and configuration

Current test source: backend/test/backend.test.ts, **22 declared cases**, using injected dependencies and stub provider responses. It requires neither backend/.env nor live Dojah credentials. Live provider behavior is a separate test stage.

[Environment inventory](../ENVIRONMENT.md) · [Policies](../POLICIES.md) · [Test plan](../TEST-PLAN.md)

## Subsequent sandbox/error validation

The current backend suite has25cases, including three additional provider-diagnostic regressions. Provider errors now give sanitized operator actions for authentication, permission, balance, rate limits, outages, and timeout/network failures. The external NIN/BVN sandbox flow passed. See [the report](../DOJAH-SANDBOX.md) and [error guide](../ERROR-GUIDE.md).
