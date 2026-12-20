/**
 * One-time setup for a deployed Althea program.
 *
 * Run it after `anchor deploy`, from the machine holding the program's
 * upgrade authority:
 *
 * ```sh
 * ALTHEA_RPC_URL=https://api.devnet.solana.com \
 * ALTHEA_BACKEND_URL=http://localhost:8080 \
 * ALTHEA_PROGRAM_ID=<your program id> \
 * ALTHEA_VALIDITY_DAYS=60 \
 * ALTHEA_CREDENTIAL_MAX_AGE_SECS=1800 \
 * npm run setup:devnet
 * ```
 *
 * The last two are the re-check policy. `ALTHEA_VALIDITY_DAYS` is how long an
 * attestation lasts before the person must be checked with the identity
 * provider again (default 60, at most 365). `ALTHEA_CREDENTIAL_MAX_AGE_SECS`
 * is how old a credential may be when it is submitted (default 1800).
 *
 * It does four things, and skips whatever is already done, so it is safe
 * to run again:
 *
 *   1. reads the issuer public key from the backend;
 *   2. creates Althea's SAS credential, listing the program's own
 *      `sas-authority` address as an authorized signer;
 *   3. creates the SAS schema the program writes against;
 *   4. initializes the program, or updates its settings, including the
 *      re-check policy, if it is already initialized.
 *
 * Nothing here touches user data: the only secret involved is the keypair
 * file, which stays on this machine.
 */

import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import { decodeProgramConfig, decodeSasCredential } from "../src/accounts.js";
import {
  DEFAULT_CREDENTIAL_MAX_AGE_SECS,
  DEFAULT_PROGRAM_ID,
  DEFAULT_VALIDITY_DAYS,
  MAX_VALIDITY_DAYS,
  SAS_CREDENTIAL_NAME,
  SAS_SCHEMA_NAME,
} from "../src/constants.js";
import { fromBytes32 } from "../src/encoding.js";
import {
  initializeInstruction,
  setIssuerKeyInstruction,
  setPolicyInstruction,
  setSasAccountsInstruction,
} from "../src/instructions.js";
import {
  configAddress,
  sasAuthorityAddress,
  sasCredentialAddress,
  sasSchemaAddress,
} from "../src/pdas.js";
import {
  changeAuthorizedSignersInstruction,
  createCredentialInstruction,
  createSchemaInstruction,
} from "../src/sas-admin.js";

const rpcUrl = process.env.ALTHEA_RPC_URL ?? "https://api.devnet.solana.com";
const backendUrl = (process.env.ALTHEA_BACKEND_URL ?? "http://localhost:8080").replace(/\/+$/, "");
const programId = new PublicKey(process.env.ALTHEA_PROGRAM_ID ?? DEFAULT_PROGRAM_ID);
const validityDays = Number(process.env.ALTHEA_VALIDITY_DAYS ?? DEFAULT_VALIDITY_DAYS);
const credentialMaxAgeSecs = Number(
  process.env.ALTHEA_CREDENTIAL_MAX_AGE_SECS ?? DEFAULT_CREDENTIAL_MAX_AGE_SECS,
);
const keypairPath =
  process.env.ALTHEA_KEYPAIR ?? join(homedir(), ".config", "solana", "id.json");

async function loadKeypair(path: string): Promise<Keypair> {
  const secret = JSON.parse(await readFile(path, "utf8")) as number[];
  return Keypair.fromSecretKey(Uint8Array.from(secret));
}

async function send(
  connection: Connection,
  instructions: TransactionInstruction[],
  authority: Keypair,
  what: string,
): Promise<void> {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
  const transaction = new Transaction({
    feePayer: authority.publicKey,
    blockhash,
    lastValidBlockHeight,
  });
  transaction.add(...instructions);
  transaction.sign(authority);

  const signature = await connection.sendRawTransaction(transaction.serialize());
  await connection.confirmTransaction(
    { signature, blockhash, lastValidBlockHeight },
    "confirmed",
  );
  console.log(`  ${what}: ${signature}`);
}

async function main(): Promise<void> {
  if (!Number.isInteger(validityDays) || validityDays < 1 || validityDays > MAX_VALIDITY_DAYS) {
    throw new Error(`ALTHEA_VALIDITY_DAYS must be a whole number from 1 to ${MAX_VALIDITY_DAYS}`);
  }
  if (
    !Number.isInteger(credentialMaxAgeSecs) ||
    credentialMaxAgeSecs < 60 ||
    credentialMaxAgeSecs > 86_400
  ) {
    throw new Error("ALTHEA_CREDENTIAL_MAX_AGE_SECS must be a whole number from 60 to 86400");
  }
  const connection = new Connection(rpcUrl, "confirmed");
  const authority = await loadKeypair(keypairPath);

  console.log(`Althea setup`);
  console.log(`  cluster:   ${rpcUrl}`);
  console.log(`  program:   ${programId.toBase58()}`);
  console.log(`  authority: ${authority.publicKey.toBase58()}`);

  // 1. The issuer key the program will trust.
  const response = await fetch(`${backendUrl}/api/issuer`);
  if (!response.ok) {
    throw new Error(`The backend at ${backendUrl} returned ${response.status}`);
  }
  const { publicKey: issuer } = (await response.json()) as {
    publicKey: { Ax: string; Ay: string };
  };
  console.log(`  issuer:    ${issuer.Ax.slice(0, 12)}… (from ${backendUrl})`);
  console.log(`  policy:    re-check every ${validityDays} days; credentials valid ${credentialMaxAgeSecs}s`);

  const sasAuthority = sasAuthorityAddress(programId);
  const credential = sasCredentialAddress(authority.publicKey, SAS_CREDENTIAL_NAME);
  const schema = sasSchemaAddress(credential, SAS_SCHEMA_NAME);

  console.log(`\nAddresses`);
  console.log(`  config:        ${configAddress(programId).toBase58()}`);
  console.log(`  sas authority: ${sasAuthority.toBase58()}`);
  console.log(`  credential:    ${credential.toBase58()}`);
  console.log(`  schema:        ${schema.toBase58()}`);

  // 2. The SAS credential. The program's own address must be able to sign
  //    against it, or every attestation fails with SAS error 5.
  console.log(`\nAttestation service`);
  const credentialAccount = await connection.getAccountInfo(credential);
  if (credentialAccount === null) {
    await send(
      connection,
      [
        createCredentialInstruction({
          payer: authority.publicKey,
          authority: authority.publicKey,
          signers: [sasAuthority, authority.publicKey],
        }),
      ],
      authority,
      "credential created",
    );
  } else {
    const existing = decodeSasCredential(credentialAccount.data);
    const authorized = existing.authorizedSigners.some((signer) => signer.equals(sasAuthority));
    if (authorized) {
      console.log("  credential already authorizes the program");
    } else {
      // Keep whoever is already listed; the list is replaced wholesale.
      await send(
        connection,
        [
          changeAuthorizedSignersInstruction({
            payer: authority.publicKey,
            authority: authority.publicKey,
            credential,
            signers: [...existing.authorizedSigners, sasAuthority],
          }),
        ],
        authority,
        "program added as authorized signer",
      );
    }
  }

  // 3. The schema. Its layout has to match what the program writes.
  if ((await connection.getAccountInfo(schema)) === null) {
    await send(
      connection,
      [
        createSchemaInstruction({
          payer: authority.publicKey,
          authority: authority.publicKey,
          credential,
        }),
      ],
      authority,
      "schema created",
    );
  } else {
    console.log("  schema already exists");
  }

  // 4. The program's own config.
  console.log(`\nProgram`);
  const configAccount = await connection.getAccountInfo(configAddress(programId));
  if (configAccount === null) {
    await send(
      connection,
      [
        initializeInstruction({
          authority: authority.publicKey,
          issuerAx: issuer.Ax,
          issuerAy: issuer.Ay,
          sasCredential: credential,
          sasSchema: schema,
          validityDays,
          credentialMaxAgeSecs,
          programId,
        }),
      ],
      authority,
      "initialized",
    );
  } else {
    const config = decodeProgramConfig(configAccount.data);
    if (!config.authority.equals(authority.publicKey)) {
      throw new Error(
        `This program's authority is ${config.authority.toBase58()}, not the loaded keypair.`,
      );
    }

    const updates: TransactionInstruction[] = [];
    if (
      fromBytes32(config.issuerAx).toString() !== issuer.Ax ||
      fromBytes32(config.issuerAy).toString() !== issuer.Ay
    ) {
      updates.push(
        setIssuerKeyInstruction({
          authority: authority.publicKey,
          issuerAx: issuer.Ax,
          issuerAy: issuer.Ay,
          programId,
        }),
      );
    }
    if (!config.sasCredential.equals(credential) || !config.sasSchema.equals(schema)) {
      updates.push(
        setSasAccountsInstruction({
          authority: authority.publicKey,
          sasCredential: credential,
          sasSchema: schema,
          programId,
        }),
      );
    }

    if (
      config.validityDays !== validityDays ||
      config.credentialMaxAgeSecs !== credentialMaxAgeSecs
    ) {
      updates.push(
        setPolicyInstruction({
          authority: authority.publicKey,
          validityDays,
          credentialMaxAgeSecs,
          programId,
        }),
      );
    }

    if (updates.length === 0) {
      console.log("  already initialized and up to date");
    } else {
      await send(connection, updates, authority, "settings updated");
    }
  }

  console.log(`\nDone. Point the SDK at this program id and the backend above.`);
}

main().catch((error: unknown) => {
  console.error(`\nSetup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
