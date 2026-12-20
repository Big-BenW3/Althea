/**
 * Prints a fresh issuer key and id-hash pepper, plus the public key the
 * on-chain program must be initialised with.
 *
 *   npm run keys
 *
 * Run once. Put the two secrets in .env (or the host's secret store) and
 * keep a safe backup: losing the pepper changes every user's nullifier,
 * and losing the private key means rotating the key on-chain.
 */

import { randomBytes } from "node:crypto";
import { Issuer } from "../src/crypto.js";

const privateKey = randomBytes(32);
const pepper = randomBytes(32);
const issuer = await Issuer.create(privateKey, pepper);

console.log("# Secrets: add to .env, never commit");
console.log(`ISSUER_PRIVATE_KEY=${privateKey.toString("hex")}`);
console.log(`ID_HASH_PEPPER=${pepper.toString("hex")}`);
console.log("");
console.log("# Public: pass to the program's initialize instruction");
console.log(`ISSUER_AX=${issuer.publicKey.Ax}`);
console.log(`ISSUER_AY=${issuer.publicKey.Ay}`);
