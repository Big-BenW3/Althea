/**
 * Setup instructions for the Solana Attestation Service.
 *
 * These are run once per deployment, by whoever owns the Althea credential:
 * create the credential, list the program's `sas-authority` address as an
 * authorized signer, and create the schema the program writes against.
 *
 * SAS has no Anchor-style tag. Its instruction data is a single byte
 * identifying the instruction, then the arguments, with every variable
 * field prefixed by its length as a 4-byte little-endian number.
 */

import { SystemProgram, TransactionInstruction, type PublicKey } from "@solana/web3.js";
import {
  SAS_CREDENTIAL_NAME,
  SAS_PROGRAM_ID,
  SAS_SCHEMA_DESCRIPTION,
  SAS_SCHEMA_FIELDS,
  SAS_SCHEMA_LAYOUT,
  SAS_SCHEMA_NAME,
  SAS_SCHEMA_VERSION,
} from "./constants.js";
import { concat, lengthPrefixed, u32le } from "./encoding.js";
import { sasCredentialAddress, sasSchemaAddress } from "./pdas.js";

/** SAS instruction numbers, from its interface definition. */
const IX_CREATE_CREDENTIAL = 0;
const IX_CREATE_SCHEMA = 1;
const IX_CHANGE_AUTHORIZED_SIGNERS = 3;

/**
 * Creates Althea's SAS credential: the issuing identity other apps see.
 *
 * `signers` is the complete list of addresses allowed to write
 * attestations under it, and must include the program's `sas-authority`
 * address — that is what lets the program attest on a user's behalf.
 */
export function createCredentialInstruction(params: {
  payer: PublicKey;
  authority: PublicKey;
  signers: PublicKey[];
  name?: string;
}): TransactionInstruction {
  const name = params.name ?? SAS_CREDENTIAL_NAME;
  const credential = sasCredentialAddress(params.authority, name);

  return new TransactionInstruction({
    programId: SAS_PROGRAM_ID,
    keys: [
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: credential, isSigner: false, isWritable: true },
      { pubkey: params.authority, isSigner: true, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      concat(
        Uint8Array.of(IX_CREATE_CREDENTIAL),
        lengthPrefixed(name),
        u32le(params.signers.length),
        ...params.signers.map((key) => key.toBytes()),
      ),
    ),
  });
}

/**
 * Creates the schema Althea writes against: version (U8), dapp_id (VecU8)
 * and issued_at (I64), i.e. the layout bytes `[0, 13, 8]`. The program
 * writes exactly these three fields, so changing the layout here means
 * changing `attestation_data` in the program too.
 */
export function createSchemaInstruction(params: {
  payer: PublicKey;
  authority: PublicKey;
  credential: PublicKey;
  name?: string;
  description?: string;
  layout?: Uint8Array;
  fieldNames?: string[];
}): TransactionInstruction {
  const name = params.name ?? SAS_SCHEMA_NAME;
  const layout = params.layout ?? SAS_SCHEMA_LAYOUT;
  const fieldNames = params.fieldNames ?? SAS_SCHEMA_FIELDS;
  const schema = sasSchemaAddress(params.credential, name, SAS_SCHEMA_VERSION);

  return new TransactionInstruction({
    programId: SAS_PROGRAM_ID,
    keys: [
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: params.authority, isSigner: true, isWritable: false },
      { pubkey: params.credential, isSigner: false, isWritable: false },
      { pubkey: schema, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      concat(
        Uint8Array.of(IX_CREATE_SCHEMA),
        lengthPrefixed(name),
        lengthPrefixed(params.description ?? SAS_SCHEMA_DESCRIPTION),
        lengthPrefixed(layout),
        u32le(fieldNames.length),
        ...fieldNames.map((field) => lengthPrefixed(field)),
      ),
    ),
  });
}

/**
 * Replaces the credential's authorized signers. The list is replaced
 * wholesale, so it must contain every address that should keep writing
 * attestations, including the program's `sas-authority`.
 */
export function changeAuthorizedSignersInstruction(params: {
  payer: PublicKey;
  authority: PublicKey;
  credential: PublicKey;
  signers: PublicKey[];
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: SAS_PROGRAM_ID,
    keys: [
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: params.authority, isSigner: true, isWritable: false },
      { pubkey: params.credential, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      concat(
        Uint8Array.of(IX_CHANGE_AUTHORIZED_SIGNERS),
        u32le(params.signers.length),
        ...params.signers.map((key) => key.toBytes()),
      ),
    ),
  });
}
