# backend

Component responsibilities and function reference: [docs/components/backend.md](../docs/components/backend.md).

Testing: [test plan](../docs/TEST-PLAN.md). Configuration: [environment inventory](../docs/ENVIRONMENT.md).

Confirms a Nigerian identity with a provider, then signs a credential the
user's own device turns into a zero-knowledge proof. It stores nothing: an
identity number exists only for the length of one request.

```sh
pnpm install
pnpm run keys          # generates an issuer key and an id pepper
cp .env.example .env  # paste them in, add your Dojah credentials
pnpm test              # 22 tests, no network needed
pnpm run dev
```

## Endpoints

| Route | What it does |
|---|---|
| `GET /health` | Liveness, and which provider is configured |
| `GET /api/issuer` | The issuer's public key. The same two numbers live in the program's config, and a proof only verifies if they match |
| `POST /api/verify` | `{ idType, idNumber, dob }` → a signed credential |

`POST /api/verify` confirms the details with the provider, works out the age
from the date of birth on record, and signs
`Poseidon("ALTC", idHash, idType, age, issuedAt)`. The response carries the
identity hash, the age, the time of the check, the signature and the issuer
key — never the identity number.

`issuedAt` is stamped after the provider answers, so it is the time of the
check. The program refuses credentials older than its configured window, so
**every attestation and every renewal needs a new call here, and therefore a
new provider lookup.** Nothing is cached between calls. If the provider stops
confirming someone, they get no credential and cannot renew.

A "no such identity" and a "date of birth does not match" get the same 422
reply on purpose. Telling them apart would let anyone test which identity
numbers are real.

## The two secrets

`pnpm run keys` writes both. Keep them in a KMS in production, back them up,
and understand what each does:

- **`ISSUER_PRIVATE_KEY`** signs credentials. Rotating it invalidates every
  credential signed by the old key; existing on-chain attestations stay
  valid. The program must be told the new key (`set_issuer_key`).
- **`ID_HASH_PEPPER`** is mixed into every identity hash, and **can never
  change**. It is what stops anyone brute-forcing 11-digit identity numbers
  against the nullifiers on-chain. A new pepper gives every user a new
  nullifier, which would let them verify a second wallet.

## Providers

`IDENTITY_PROVIDER=dojah` uses Dojah's NIN and BVN lookups. `mock` accepts
test data and is refused outright when `NODE_ENV=production`.

Both fail closed: if the provider is unreachable the request gets a 503, and
nobody is verified on a guess. Provider errors are logged without any request
body, so an identity number cannot end up in a log file.
