# Environment inventory and recovery

This inventory comes from backend/src/config.ts, sdk/scripts/setup-deployment.ts, SDK constructor options, and Anchor.toml. It records variable names and public defaults, not secret values. The backend file was subsequently loaded only for configuration validation; no secret values or wallet contents were printed. Hosting dashboards and the old Ubuntu environment were not inspected.

## Do the existing local tests need the lost .env?

**No.** Backend tests inject an issuer and stub provider responses; circuit tests use synthetic values and local artifacts; program tests create a LiteSVM deployment with test-only identities; SDK encoding tests use constructed inputs. Missing production secrets do not prevent preparing and running these suites. Toolchains, dependencies, generated circuit build files, and matching program fixtures are separate prerequisites.

## Backend configuration

The server imports dotenv/config. When started through the backend workspace task, its working directory is backend/, so backend/.env is the expected file. Do not assume a root .env is automatically loaded.

| Variable | Required when | Default / format | Handling or recovery source |
|---|---|---|---|
| ISSUER_PRIVATE_KEY | Starting the backend with either provider | 32bytes encoded as64hex characters; no default | Secret: recover from the existing issuer deployment's environment/secret store or backup |
| ID_HASH_PEPPER | Starting the backend with either provider | 32bytes encoded as64hex characters; no default | Secret: recover the original value for an existing deployment; do not silently replace |
| IDENTITY_PROVIDER | Optional selection | dojah in code; .env.example explicitly selects mock | Public setting: mock for isolated development; dojah for provider checks |
| DOJAH_BASE_URL | Optional with Dojah | https://sandbox.dojah.io | Public endpoint setting; actual environment must match provider account |
| DOJAH_APP_ID | provider=dojah | No default | Server-side provider credential identifier, from the account dashboard/configuration |
| DOJAH_SECRET_KEY | provider=dojah | No default | Secret, from the provider account/secret store |
| PORT | Optional | 3001; integer1..65535 | Deployment configuration |
| CORS_ORIGINS | Optional | *; or comma-separated origins | Allowed frontend URLs |
| RATE_LIMIT_PER_MINUTE | Optional | 10; positive integer | Operational setting |
| TRUST_PROXY_HOPS | Optional | 0; nonnegative integer | Match actual hosting/reverse-proxy arrangement |
| NODE_ENV | Optional, relevant to provider guard | Not set by loadConfig | production rejects mock; development is suitable for isolated local work |

The backend's keys helper creates new secrets; it does not recover old ones. It must not be run as an accidental replacement for a lost production configuration.

## Administrative deployment-script configuration

These are read directly from process.env by sdk/scripts/setup-deployment.ts. That script does **not** import dotenv: a .env file alone will not configure it. Use the shell or an explicit environment-file loader when this administrative step is actually authorized. sdk/.env.example is a reference template only.

| Variable | Current code default | Meaning |
|---|---|---|
| ALTHEA_RPC_URL | https://api.devnet.solana.com | Target RPC endpoint; a paid-provider URL may embed a secret token |
| ALTHEA_BACKEND_URL | http://localhost:8080 | Issuer base URL; explicitly set http://localhost:3001 for the backend's default port |
| ALTHEA_PROGRAM_ID | 3db7CQ7EgBdoRmUjsVxW8wecsiBahEqPJES3ygyvzeUa | Public Althea program address |
| ALTHEA_VALIDITY_DAYS | 60 | Initial/updated attestation lifetime,1..365days |
| ALTHEA_CREDENTIAL_MAX_AGE_SECS | 1800 | Initial/updated credential admission window,60..86400seconds |
| ALTHEA_KEYPAIR | ~/.config/solana/id.json | Local path to the deployment/admin signing key file; keep its contents private |

The backend3001 versus deployment-script8080 default mismatch remains a documented cleanup item. The reference deployment template explicitly uses3001 rather than changing runtime code in a documentation pass.

Anchor.toml separately selects devnet and ~/.config/solana/id.json. Container-local testing must deliberately use a local runtime; do not assume a generic anchor command is guaranteed to stay local.

## SDK options are not required environment variables

createAlthea receives backendUrl, connection, artifacts, optional programId, and optional fetch from its caller. The wallet provides publicKey and signTransaction when submitting. Artifact locations can be filesystem paths in Node or served URLs in a browser. A consuming frontend may map its own environment variables into those options, but this repository does not prescribe NEXT_PUBLIC_* or VITE_* names.

The current library has **no required LIGHT_PROTOCOL_API_KEY or SAS_API_KEY**. Light Protocol is a linked verification library; SAS is reached through on-chain instructions. Public SAS/config addresses and issuer public keys are not signing secrets.

## Recovery checklist

1. Identify whether the old deployment and its hosting project still exist. A public URL can help identify public API locations and the hosting provider; it does not normally expose backend secrets.
2. Under the owner's authenticated account, inspect the hosting project's environment/secret configuration or deployment backups. Do not paste values into chat or source control.
3. Check authorized backups of the old Ubuntu deployment configuration, secret manager, or environment-file references. This documentation task does not access that old system.
4. Recover issuer key and pepper together and verify that the issuer public key matches the intended program configuration before resuming issuance.
5. Public /api/issuer output and on-chain config can help identify the expected issuer public key, program/SAS addresses, and policy; they do not restore the issuer's private signing material or pepper.
6. If the original pepper is unavailable, treat replacement as an explicit identity-migration decision: source comments explain that changing it changes users' identity hashes/nullifiers. A fresh isolated demo can use separate development secrets, but that is not restoration of existing identities.
7. A lost deployment authority key is distinct from a lost environment file. An ALTHEA_KEYPAIR path is only a location, not a backup of the key itself.

Only recover settings from systems/accounts the owner controls. No secret values belong in the public website bundle, these documents, screenshots, Git, or npm package.

[Component responsibilities](components/README.md) · [Test plan](TEST-PLAN.md) · [Policies](POLICIES.md)

## Existing Render deployment

Owner-provided service URL: https://africazk-backend.onrender.com

Use the corresponding service in your authenticated Render dashboard to
recover the existing backend environment configuration. The public
/api/issuer endpoint can identify a public issuer key if the service is
reachable; it cannot recover the issuer private key or identity pepper.
A public check on 2026-12-20 reached the Render service, but GET /api/issuer returned HTTP 404 with endpoint-not-found JSON. The deployed routes may differ from this checkout; current issuer settings remain unconfirmed.

## Current local configuration

ISSUER_PRIVATE_KEY, ID_HASH_PEPPER, DOJAH_APP_ID, and DOJAH_SECRET_KEY are now present, and backend configuration validation passes. The issuer variable was renamed from AFRICAZK_PRIVATE_KEY while preserving its value; a fresh32-byte pepper was generated directly into backend/.env without displaying it. The configured backend startup/health/issuer checks and94local cases passed. See [the follow-up report](ENV-RERUN.md). External Dojah sandbox NIN/BVN integration has now passed; no production lookup or external on-chain issuer update was performed.

The opt-in sandbox runner forces https://sandbox.dojah.io and uses the current backend environment privately. See [the execution report](DOJAH-SANDBOX.md); do not put keys or pepper in test fixtures.
