/**
 * A whole Althea deployment inside one process.
 *
 * LiteSVM runs the real Solana runtime, and the two programs loaded here
 * are the real compiled binaries: anchor/target/deploy/althea.so and the
 * Solana Attestation Service built from its own source. So everything
 * these tests exercise — the Groth16 check, the program addresses, the
 * hand-built SAS instruction bytes — is the same code a devnet
 * deployment would run. What LiteSVM cannot tell us is covered in the
 * README: fees, congestion, and RPC behaviour.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import { Clock, FailedTransactionMetadata, LiteSVM, type TransactionMetadata } from "litesvm";
// The real issuer from the backend, so these tests prove the backend's own
// credentials verify on-chain rather than ones written for the test.
import { Issuer } from "../../backend/src/crypto.js";
import { SAS_CREDENTIAL_NAME, SAS_PROGRAM_ID, SAS_SCHEMA_NAME, VERIFY_COMPUTE_UNITS } from "../src/constants.js";
import { initializeInstruction, programDataAddress } from "../src/instructions.js";
import { sasAuthorityAddress, sasCredentialAddress, sasSchemaAddress } from "../src/pdas.js";
import { createCredentialInstruction, createSchemaInstruction } from "../src/sas-admin.js";
import { loadArtifacts } from "../src/node.js";
import type { CircuitArtifacts } from "../src/types.js";

const here = dirname(fileURLToPath(import.meta.url));
export const FIXTURES = join(here, "fixtures");
export const ARTIFACTS = join(here, "..", "artifacts");

/** The loader that owns upgradeable programs and holds their authority. */
const BPF_LOADER_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

/** Program id of the binary in test/fixtures, from anchor/Anchor.toml. */
export const ALTHEA_PROGRAM_ID = new PublicKey("3db7CQ7EgBdoRmUjsVxW8wecsiBahEqPJES3ygyvzeUa");

const ONE_SOL = 1_000_000_000n;

/** Policy the test deployment runs with. */
export const POLICY = { validityDays: 60, credentialMaxAgeSecs: 1800 } as const;

/** Where the cluster clock starts: a realistic date, not the 1970 epoch. */
export const START_TIME = 1_800_000_000n;

/**
 * Installs a program the way `solana program deploy` does: upgradeable,
 * with an upgrade authority recorded against it.
 *
 * The runtime creates both accounts itself, but leaves the upgrade
 * authority empty. Althea's `initialize` insists the caller is that
 * authority, so the data account's 45-byte header is rewritten here to
 * name one: variant 3, deployment slot, then `Some(authority)`. The ELF
 * that follows is left untouched.
 */
function deployUpgradeable(
  svm: LiteSVM,
  programId: PublicKey,
  elf: Uint8Array,
  upgradeAuthority: PublicKey,
): void {
  svm.addProgramWithLoader(
    programId.toBase58() as never,
    elf as never,
    BPF_LOADER_UPGRADEABLE.toBase58() as never,
  );

  const dataAddress = programDataAddress(programId);
  const existing = accountData(svm, dataAddress);
  if (existing === null) throw new Error("The runtime did not create a program data account");

  const data = Uint8Array.from(existing);
  new DataView(data.buffer).setUint32(0, 3, true);
  new DataView(data.buffer).setBigUint64(4, 0n, true); // deployed in slot 0
  data[12] = 1; //                                       Some(authority)
  data.set(upgradeAuthority.toBytes(), 13);

  svm.setAccount({
    address: dataAddress.toBase58(),
    data,
    executable: false,
    lamports: ONE_SOL,
    programAddress: BPF_LOADER_UPGRADEABLE.toBase58(),
    space: BigInt(data.length),
  } as never);
}

/** Signs a transaction and hands it to the runtime in the shape it wants. */
export function send(
  svm: LiteSVM,
  instructions: TransactionInstruction[],
  signers: Keypair[],
): TransactionMetadata | FailedTransactionMetadata {
  const feePayer = signers[0]!;
  // Two identical transactions would share a signature, and a cluster
  // rejects the second as already processed. A fresh blockhash each time
  // keeps repeat verifications distinct, as a real wallet's would be.
  svm.expireBlockhash();
  const transaction = new Transaction({
    feePayer: feePayer.publicKey,
    blockhash: svm.latestBlockhash(),
    lastValidBlockHeight: 1_000_000,
  });
  transaction.add(...instructions);
  transaction.sign(...signers);

  // LiteSVM takes a transaction as message bytes plus a signature per
  // signing address; web3.js already lists them in the required order.
  return svm.sendTransaction({
    messageBytes: transaction.serializeMessage(),
    signatures: Object.fromEntries(
      transaction.signatures.map(({ publicKey, signature }) => [
        publicKey.toBase58(),
        signature,
      ]),
    ),
  } as never);
}

/** Sends a verification, adding the compute budget the proof check needs. */
export function sendVerification(
  svm: LiteSVM,
  instruction: TransactionInstruction,
  wallet: Keypair,
): TransactionMetadata | FailedTransactionMetadata {
  return send(
    svm,
    [
      ComputeBudgetProgram.setComputeUnitLimit({ units: VERIFY_COMPUTE_UNITS }),
      instruction,
    ],
    [wallet],
  );
}

export function failed(
  result: TransactionMetadata | FailedTransactionMetadata,
): result is FailedTransactionMetadata {
  return result instanceof FailedTransactionMetadata;
}

/** The Anchor error number in a failed result, or undefined. */
export function errorCode(result: FailedTransactionMetadata): number | undefined {
  const match = /custom program error: 0x([0-9a-f]+)/i.exec(result.meta().logs().join("\n"));
  return match ? Number.parseInt(match[1]!, 16) : undefined;
}

/** Sets the cluster clock to an exact Unix time. */
export function setClockTime(svm: LiteSVM, unixTimestamp: bigint): void {
  const clock = svm.getClock();
  svm.setClock(
    new Clock(
      clock.slot,
      clock.epochStartTimestamp,
      clock.epoch,
      clock.leaderScheduleEpoch,
      unixTimestamp,
    ),
  );
}

/** Moves the cluster clock forward, for testing expiry. */
export function advanceClock(svm: LiteSVM, seconds: number): void {
  const clock = svm.getClock();
  svm.setClock(
    new Clock(
      clock.slot + 1n,
      clock.epochStartTimestamp,
      clock.epoch,
      clock.leaderScheduleEpoch,
      clock.unixTimestamp + BigInt(seconds),
    ),
  );
}

export interface Deployment {
  svm: LiteSVM;
  /** Program upgrade authority, SAS credential owner, Althea authority. */
  admin: Keypair;
  issuer: Issuer;
  artifacts: CircuitArtifacts;
  sasCredential: PublicKey;
  sasSchema: PublicKey;
  sasAuthority: PublicKey;
  /** Funds a fresh wallet and returns it. */
  wallet(): Keypair;
}

/**
 * Brings up both programs, the SAS credential and schema, and the Althea
 * config — the same five steps a real deployment goes through.
 */
export async function deploy(): Promise<Deployment> {
  const svm = new LiteSVM();
  const admin = Keypair.generate();

  svm.airdrop(admin.publicKey.toBase58() as never, 100n * ONE_SOL as never);

  // SAS is not upgradeable in these tests; it only needs to execute.
  svm.addProgramFromFile(
    SAS_PROGRAM_ID.toBase58() as never,
    join(FIXTURES, "solana_attestation_service.so"),
  );
  deployUpgradeable(
    svm,
    ALTHEA_PROGRAM_ID,
    readFileSync(join(FIXTURES, "althea.so")),
    admin.publicKey,
  );
  // An upgradeable program cannot be called in the slot it was deployed in,
  // so move past it exactly as a real cluster would.
  svm.warpToSlot(10n);
  setClockTime(svm, START_TIME);

  const sasAuthority = sasAuthorityAddress(ALTHEA_PROGRAM_ID);
  const sasCredential = sasCredentialAddress(admin.publicKey, SAS_CREDENTIAL_NAME);
  const sasSchema = sasSchemaAddress(sasCredential, SAS_SCHEMA_NAME);

  // The program's own address must be an authorized signer, or SAS refuses
  // to let it write attestations.
  const credentialResult = send(
    svm,
    [
      createCredentialInstruction({
        payer: admin.publicKey,
        authority: admin.publicKey,
        signers: [sasAuthority, admin.publicKey],
      }),
      createSchemaInstruction({
        payer: admin.publicKey,
        authority: admin.publicKey,
        credential: sasCredential,
      }),
    ],
    [admin],
  );
  if (failed(credentialResult)) {
    throw new Error(`SAS setup failed: ${credentialResult.meta().logs().join("\n")}`);
  }

  // A fixed key and pepper keep these tests reproducible. Both are random
  // 32-byte secrets in a real deployment.
  const issuer = await Issuer.create(
    Buffer.alloc(32, 7),
    Buffer.alloc(32, 11),
  );

  const initResult = send(
    svm,
    [
      initializeInstruction({
        authority: admin.publicKey,
        issuerAx: issuer.publicKey.Ax,
        issuerAy: issuer.publicKey.Ay,
        sasCredential,
        sasSchema,
        validityDays: POLICY.validityDays,
        credentialMaxAgeSecs: POLICY.credentialMaxAgeSecs,
        programId: ALTHEA_PROGRAM_ID,
      }),
    ],
    [admin],
  );
  if (failed(initResult)) {
    throw new Error(`initialize failed: ${initResult.meta().logs().join("\n")}`);
  }

  return {
    svm,
    admin,
    issuer,
    artifacts: await loadArtifacts(ARTIFACTS),
    sasCredential,
    sasSchema,
    sasAuthority,
    wallet() {
      const keypair = Keypair.generate();
      svm.airdrop(keypair.publicKey.toBase58() as never, 10n * ONE_SOL as never);
      return keypair;
    },
  };
}

/** Account data at an address, or null when the account does not exist. */
export function accountData(svm: LiteSVM, address: PublicKey): Uint8Array | null {
  const account = svm.getAccount(address.toBase58() as never);
  return account.exists ? new Uint8Array(account.data) : null;
}
