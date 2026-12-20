//! Calls into the Solana Attestation Service (SAS).
//!
//! SAS is a separate on-chain program. Writing an attestation there lets any
//! SAS-aware app recognise an Althea-verified wallet without knowing this
//! program's account layout.
//!
//! The two instructions below are built by hand from the SAS interface
//! definition (idl/solana_attestation_service.json in the SAS repository)
//! rather than through a client crate, which keeps this program free of
//! that crate's Solana version requirements.
//!
//! Althea signs as the program address `["sas-authority"]`. That address
//! must be listed in the `authorized_signers` of Althea's SAS credential,
//! or SAS rejects the call with its error 5 (SignerNotAuthorized).

use crate::state::SAS_AUTHORITY_SEED;
use anchor_lang::{
    prelude::*,
    solana_program::{
        instruction::{AccountMeta, Instruction},
        program::invoke_signed,
    },
};

/// The Solana Attestation Service program (same address on devnet and mainnet).
pub const SAS_PROGRAM_ID: Pubkey = pubkey!("22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG");

/// SAS instruction numbers (the first byte of instruction data).
const IX_CREATE_ATTESTATION: u8 = 6;
const IX_CLOSE_ATTESTATION: u8 = 7;

/// Version byte written into each SAS attestation's data.
const ATTESTATION_DATA_VERSION: u8 = 1;

/// The data stored in a SAS attestation. It must match the Althea schema:
///
/// | field     | SAS type   | bytes                              |
/// |-----------|------------|------------------------------------|
/// | version   | U8 (0)     | 1                                  |
/// | dapp_id   | VecU8 (13) | 4-byte little-endian length, then 32 |
/// | issued_at | I64 (8)    | 8, little-endian                   |
///
/// So the schema layout bytes are `[0, 13, 8]`.
pub fn attestation_data(dapp_id: &[u8; 32], issued_at: i64) -> Vec<u8> {
    let mut data = Vec::with_capacity(1 + 4 + 32 + 8);
    data.push(ATTESTATION_DATA_VERSION);
    data.extend_from_slice(&(dapp_id.len() as u32).to_le_bytes());
    data.extend_from_slice(dapp_id);
    data.extend_from_slice(&issued_at.to_le_bytes());
    data
}

/// Creates a SAS attestation, signed by Althea's program address.
///
/// `nonce` selects which attestation address is used. SAS derives the
/// address from (credential, schema, nonce) and rejects any other account.
/// `expiry` is Unix seconds, or zero for no expiry.
#[allow(clippy::too_many_arguments)]
pub fn create_attestation<'info>(
    payer: &AccountInfo<'info>,
    sas_authority: &AccountInfo<'info>,
    credential: &AccountInfo<'info>,
    schema: &AccountInfo<'info>,
    attestation: &AccountInfo<'info>,
    system_program: &AccountInfo<'info>,
    sas_authority_bump: u8,
    nonce: Pubkey,
    data: Vec<u8>,
    expiry: i64,
) -> Result<()> {
    // Instruction data: number, nonce, length-prefixed data, expiry.
    let mut ix_data = Vec::with_capacity(1 + 32 + 4 + data.len() + 8);
    ix_data.push(IX_CREATE_ATTESTATION);
    ix_data.extend_from_slice(nonce.as_ref());
    ix_data.extend_from_slice(&(data.len() as u32).to_le_bytes());
    ix_data.extend_from_slice(&data);
    ix_data.extend_from_slice(&expiry.to_le_bytes());

    let instruction = Instruction {
        program_id: SAS_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(payer.key(), true),
            AccountMeta::new_readonly(sas_authority.key(), true),
            AccountMeta::new_readonly(credential.key(), false),
            AccountMeta::new_readonly(schema.key(), false),
            AccountMeta::new(attestation.key(), false),
            AccountMeta::new_readonly(system_program.key(), false),
        ],
        data: ix_data,
    };

    invoke_signed(
        &instruction,
        &[
            payer.clone(),
            sas_authority.clone(),
            credential.clone(),
            schema.clone(),
            attestation.clone(),
            system_program.clone(),
        ],
        &[&[SAS_AUTHORITY_SEED, &[sas_authority_bump]]],
    )?;
    Ok(())
}

/// Closes a SAS attestation and sends its rent to `refund_to`.
#[allow(clippy::too_many_arguments)]
pub fn close_attestation<'info>(
    refund_to: &AccountInfo<'info>,
    sas_authority: &AccountInfo<'info>,
    credential: &AccountInfo<'info>,
    attestation: &AccountInfo<'info>,
    event_authority: &AccountInfo<'info>,
    system_program: &AccountInfo<'info>,
    sas_program: &AccountInfo<'info>,
    sas_authority_bump: u8,
) -> Result<()> {
    let instruction = Instruction {
        program_id: SAS_PROGRAM_ID,
        accounts: vec![
            // SAS only credits this account; it does not require its signature.
            AccountMeta::new(refund_to.key(), false),
            AccountMeta::new_readonly(sas_authority.key(), true),
            AccountMeta::new_readonly(credential.key(), false),
            AccountMeta::new(attestation.key(), false),
            AccountMeta::new_readonly(event_authority.key(), false),
            AccountMeta::new_readonly(system_program.key(), false),
            AccountMeta::new_readonly(sas_program.key(), false),
        ],
        data: vec![IX_CLOSE_ATTESTATION],
    };

    invoke_signed(
        &instruction,
        &[
            refund_to.clone(),
            sas_authority.clone(),
            credential.clone(),
            attestation.clone(),
            event_authority.clone(),
            system_program.clone(),
            sas_program.clone(),
        ],
        &[&[SAS_AUTHORITY_SEED, &[sas_authority_bump]]],
    )?;
    Ok(())
}

/// True when `attestation` currently holds a live SAS attestation.
pub fn attestation_exists(attestation: &AccountInfo) -> bool {
    attestation.owner == &SAS_PROGRAM_ID && !attestation.data_is_empty()
}
