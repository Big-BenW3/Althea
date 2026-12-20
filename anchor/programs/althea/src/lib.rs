//! Althea: zero-knowledge identity attestations for Solana.
//!
//! A user proves, with a Groth16 proof made on their own device, that the
//! Althea issuer confirmed them as an adult holder of a Nigerian identity
//! document. This program verifies that proof on-chain and records the
//! result. No personal data is ever sent to or stored by the program.
//!
//! What `verify_and_attest` guarantees:
//!
//! 1. The proof is mathematically valid (Groth16, checked on-chain).
//! 2. The credential behind it was signed by the issuer key in the config.
//! 3. The proof was made for the wallet that signed the transaction.
//! 4. The credential is recent: the identity provider confirmed the person
//!    within the last `credential_max_age_secs`, so every attestation and
//!    every renewal rests on a fresh check, not on one made months ago.
//! 5. One identity is tied to one wallet, forever (the nullifier record).
//!
//! How long an attestation lasts is a protocol setting, not a choice made by
//! whoever submits the proof.
//!
//! The result is written twice: to an [`AttestationRecord`] owned by this
//! program, and to the Solana Attestation Service for other apps to read.

use anchor_lang::prelude::*;

pub mod errors;
pub mod sas;
pub mod state;
pub mod verifier;

use errors::AltheaError;
use state::*;
use verifier::Proof;

declare_id!("3db7CQ7EgBdoRmUjsVxW8wecsiBahEqPJES3ygyvzeUa");

/// Longest attestation lifetime the authority may configure: one year.
/// Short lifetimes are the point: they are how Althea keeps asking the
/// identity provider whether a person is still who they were.
pub const MAX_VALIDITY_DAYS: u32 = 365;
/// Credential age limits the authority may configure, in seconds. The floor
/// leaves a phone time to prove and sign; the ceiling is one day.
pub const MIN_CREDENTIAL_AGE_SECS: u32 = 60;
pub const MAX_CREDENTIAL_AGE_SECS: u32 = 86_400;
/// How far ahead of the cluster clock a credential's time may be. Covers
/// clock drift between the backend and the validators, nothing more.
const CLOCK_SKEW_SECS: i64 = 120;
const SECONDS_PER_DAY: i64 = 86_400;

/// Rejects settings outside the supported ranges.
fn check_policy(validity_days: u32, credential_max_age_secs: u32) -> Result<()> {
    require!(
        (1..=MAX_VALIDITY_DAYS).contains(&validity_days),
        AltheaError::ValidityTooLong
    );
    require!(
        (MIN_CREDENTIAL_AGE_SECS..=MAX_CREDENTIAL_AGE_SECS).contains(&credential_max_age_secs),
        AltheaError::InvalidPolicy
    );
    Ok(())
}

#[program]
pub mod althea {
    use super::*;

    /// One-time setup. Only the program's upgrade authority may call it, so
    /// nobody can claim a fresh deployment before its owner does.
    ///
    /// `issuer_ax` / `issuer_ay` are the backend's public key as 32-byte
    /// big-endian numbers (GET /api/issuer on the backend).
    pub fn initialize(
        ctx: Context<Initialize>,
        issuer_ax: [u8; 32],
        issuer_ay: [u8; 32],
        sas_credential: Pubkey,
        sas_schema: Pubkey,
        validity_days: u32,
        credential_max_age_secs: u32,
    ) -> Result<()> {
        check_policy(validity_days, credential_max_age_secs)?;
        let config = &mut ctx.accounts.config;
        config.validity_days = validity_days;
        config.credential_max_age_secs = credential_max_age_secs;
        config.authority = ctx.accounts.authority.key();
        config.issuer_ax = issuer_ax;
        config.issuer_ay = issuer_ay;
        config.sas_credential = sas_credential;
        config.sas_schema = sas_schema;
        config.bump = ctx.bumps.config;
        config.sas_authority_bump = ctx.bumps.sas_authority;
        Ok(())
    }

    /// Replaces the issuer key, for example after the backend key is rotated.
    /// Existing attestations stay valid; credentials signed by the old key
    /// stop producing valid proofs immediately.
    pub fn set_issuer_key(
        ctx: Context<Administer>,
        issuer_ax: [u8; 32],
        issuer_ay: [u8; 32],
    ) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.issuer_ax = issuer_ax;
        config.issuer_ay = issuer_ay;
        emit!(IssuerKeyChanged { issuer_ax, issuer_ay });
        Ok(())
    }

    /// Points the program at a different SAS credential and schema.
    pub fn set_sas_accounts(
        ctx: Context<Administer>,
        sas_credential: Pubkey,
        sas_schema: Pubkey,
    ) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.sas_credential = sas_credential;
        config.sas_schema = sas_schema;
        Ok(())
    }

    /// Changes how long attestations last and how fresh a credential must be.
    /// Applies to attestations issued from now on; existing ones keep the
    /// expiry they were given.
    pub fn set_policy(
        ctx: Context<Administer>,
        validity_days: u32,
        credential_max_age_secs: u32,
    ) -> Result<()> {
        check_policy(validity_days, credential_max_age_secs)?;
        let config = &mut ctx.accounts.config;
        config.validity_days = validity_days;
        config.credential_max_age_secs = credential_max_age_secs;
        Ok(())
    }

    /// Hands control of the program's settings to another address.
    pub fn set_authority(ctx: Context<Administer>, new_authority: Pubkey) -> Result<()> {
        ctx.accounts.config.authority = new_authority;
        Ok(())
    }

    /// Verifies an identity proof and issues or renews the wallet's
    /// attestation for one dApp.
    ///
    /// * `nullifier`: public signal 0 of the proof, 32 bytes big-endian.
    /// * `dapp_id`: any 32 bytes naming the dApp (its program id is the
    ///   natural choice). All zeros means a general-purpose attestation.
    /// * `issued_at`: public signal 5 of the proof, the moment the identity
    ///   provider confirmed the person (Unix seconds).
    ///
    /// The attestation lasts `config.validity_days`; the caller cannot pick.
    /// Calling this again for the same wallet and dApp renews the
    /// attestation, unless it was revoked, but only with a credential issued
    /// within `config.credential_max_age_secs`. So a renewal always follows a
    /// new identity check.
    pub fn verify_and_attest(
        ctx: Context<VerifyAndAttest>,
        proof: Proof,
        nullifier: [u8; 32],
        dapp_id: [u8; 32],
        issued_at: i64,
    ) -> Result<()> {
        let config = &ctx.accounts.config;
        let wallet = ctx.accounts.wallet.key();
        let now = Clock::get()?.unix_timestamp;

        // 0. Freshness. Checked first because it is cheap and needs no proof.
        //    A credential from the future is refused too, or a backend with a
        //    fast clock could mint credentials that stay fresh for longer.
        require!(
            issued_at <= now.saturating_add(CLOCK_SKEW_SECS),
            AltheaError::CredentialFromFuture
        );
        require!(
            now.saturating_sub(issued_at) <= i64::from(config.credential_max_age_secs),
            AltheaError::CredentialTooOld
        );
        // 1. The proof. The issuer key and wallet are taken from the config
        //    and the signer, never from the caller, so a proof for another
        //    issuer or another wallet fails here.
        verifier::verify_identity_proof(
            &proof,
            &nullifier,
            &config.issuer_ax,
            &config.issuer_ay,
            &wallet,
            issued_at,
        )?;

        // 2. One identity, one wallet. A fresh record is claimed by this
        //    wallet; an existing one must already belong to it.
        let nullifier_record = &mut ctx.accounts.nullifier_record;
        if nullifier_record.wallet == Pubkey::default() {
            nullifier_record.wallet = wallet;
            nullifier_record.first_verified_at = now;
            nullifier_record.bump = ctx.bumps.nullifier_record;
        } else {
            require_keys_eq!(
                nullifier_record.wallet,
                wallet,
                AltheaError::IdentityBoundToAnotherWallet
            );
        }

        // 3. The attestation for this dApp: create it, or renew it.
        let attestation = &mut ctx.accounts.attestation_record;
        require!(!attestation.revoked, AltheaError::AttestationRevoked);

        // Never zero: an attestation always expires, so a dApp can always
        // tell how stale the underlying identity check might be.
        let expires_at = now
            .checked_add(i64::from(config.validity_days) * SECONDS_PER_DAY)
            .ok_or(AltheaError::ValidityTooLong)?;

        if attestation.issue_count == 0 {
            attestation.wallet = wallet;
            attestation.dapp_id = dapp_id;
            attestation.bump = ctx.bumps.attestation_record;
        }
        // The time of the identity check, not of the transaction.
        attestation.issued_at = issued_at;
        attestation.expires_at = expires_at;
        attestation.issue_count = attestation.issue_count.saturating_add(1);
        let renewed = attestation.issue_count > 1;

        // 4. Mirror it in the Solana Attestation Service. On renewal the old
        //    SAS attestation is closed first, because SAS cannot overwrite.
        //    This record's own address is the SAS nonce: it is unique per
        //    wallet and dApp, so each pair gets its own SAS attestation.
        let nonce = attestation.key();
        let sas_authority_bump = config.sas_authority_bump;

        if sas::attestation_exists(&ctx.accounts.sas_attestation) {
            sas::close_attestation(
                &ctx.accounts.wallet.to_account_info(),
                &ctx.accounts.sas_authority,
                &ctx.accounts.sas_credential,
                &ctx.accounts.sas_attestation,
                &ctx.accounts.sas_event_authority,
                &ctx.accounts.system_program.to_account_info(),
                &ctx.accounts.sas_program,
                sas_authority_bump,
            )?;
        }
        sas::create_attestation(
            &ctx.accounts.wallet.to_account_info(),
            &ctx.accounts.sas_authority,
            &ctx.accounts.sas_credential,
            &ctx.accounts.sas_schema,
            &ctx.accounts.sas_attestation,
            &ctx.accounts.system_program.to_account_info(),
            sas_authority_bump,
            nonce,
            sas::attestation_data(&dapp_id, issued_at),
            expires_at,
        )?;

        emit!(Attested { wallet, dapp_id, issued_at, expires_at, renewed });
        Ok(())
    }

    /// Revokes a wallet's attestation for one dApp and closes its SAS
    /// attestation. Authority only. The record is kept, marked revoked, so
    /// the wallet cannot simply verify again.
    pub fn revoke_attestation(ctx: Context<ChangeRevocation>, dapp_id: [u8; 32]) -> Result<()> {
        let attestation = &mut ctx.accounts.attestation_record;
        require!(!attestation.revoked, AltheaError::AttestationRevoked);
        attestation.revoked = true;

        if sas::attestation_exists(&ctx.accounts.sas_attestation) {
            // The wallet paid the SAS rent, so the wallet gets it back.
            sas::close_attestation(
                &ctx.accounts.wallet,
                &ctx.accounts.sas_authority,
                &ctx.accounts.sas_credential,
                &ctx.accounts.sas_attestation,
                &ctx.accounts.sas_event_authority,
                &ctx.accounts.system_program.to_account_info(),
                &ctx.accounts.sas_program,
                ctx.accounts.config.sas_authority_bump,
            )?;
        }

        emit!(Revoked { wallet: attestation.wallet, dapp_id });
        Ok(())
    }

    /// Undoes a revocation. Authority only. The attestation comes back
    /// expired, so the wallet must prove its identity again before it is
    /// valid; that fresh proof also recreates the SAS attestation.
    pub fn reinstate_attestation(ctx: Context<ChangeRevocation>, dapp_id: [u8; 32]) -> Result<()> {
        let attestation = &mut ctx.accounts.attestation_record;
        require!(attestation.revoked, AltheaError::AttestationNotRevoked);
        attestation.revoked = false;
        attestation.expires_at = Clock::get()?.unix_timestamp;

        emit!(Reinstated { wallet: attestation.wallet, dapp_id });
        Ok(())
    }
}

// ── Account lists ───────────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + ProgramConfig::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Account<'info, ProgramConfig>,

    /// CHECK: Holds no data. Derived here only to record its bump.
    #[account(seeds = [SAS_AUTHORITY_SEED], bump)]
    pub sas_authority: UncheckedAccount<'info>,

    #[account(mut)]
    pub authority: Signer<'info>,

    /// This program, used to find its upgrade record.
    #[account(
        constraint = program.programdata_address()? == Some(program_data.key())
            @ AltheaError::NotUpgradeAuthority
    )]
    pub program: Program<'info, crate::program::Althea>,

    /// The program's upgrade record. Its upgrade authority must be the signer.
    #[account(
        constraint = program_data.upgrade_authority_address == Some(authority.key())
            @ AltheaError::NotUpgradeAuthority
    )]
    pub program_data: Account<'info, ProgramData>,

    pub system_program: Program<'info, System>,
}

/// Any settings change. The signer must be the config's authority.
#[derive(Accounts)]
pub struct Administer<'info> {
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = authority @ AltheaError::Unauthorized
    )]
    pub config: Account<'info, ProgramConfig>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(proof: Proof, nullifier: [u8; 32], dapp_id: [u8; 32], issued_at: i64)]
pub struct VerifyAndAttest<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ProgramConfig>>,

    /// Created the first time an identity is proven; reused afterwards.
    #[account(
        init_if_needed,
        payer = wallet,
        space = 8 + NullifierRecord::INIT_SPACE,
        seeds = [NULLIFIER_SEED, nullifier.as_ref()],
        bump
    )]
    pub nullifier_record: Box<Account<'info, NullifierRecord>>,

    /// Created on first verification for this dApp; updated on renewal.
    #[account(
        init_if_needed,
        payer = wallet,
        space = 8 + AttestationRecord::INIT_SPACE,
        seeds = [ATTESTATION_SEED, wallet.key().as_ref(), dapp_id.as_ref()],
        bump
    )]
    pub attestation_record: Box<Account<'info, AttestationRecord>>,

    /// The wallet being verified. Pays for the new accounts.
    #[account(mut)]
    pub wallet: Signer<'info>,

    /// CHECK: The address this program signs SAS calls with. Verified by seeds.
    #[account(seeds = [SAS_AUTHORITY_SEED], bump = config.sas_authority_bump)]
    pub sas_authority: UncheckedAccount<'info>,

    /// CHECK: Must be the credential named in the config.
    #[account(address = config.sas_credential @ AltheaError::WrongSasAccount)]
    pub sas_credential: UncheckedAccount<'info>,

    /// CHECK: Must be the schema named in the config.
    #[account(address = config.sas_schema @ AltheaError::WrongSasAccount)]
    pub sas_schema: UncheckedAccount<'info>,

    /// CHECK: SAS derives and checks this address itself, from the
    /// credential, the schema and the nonce (the attestation record's address).
    #[account(mut)]
    pub sas_attestation: UncheckedAccount<'info>,

    /// CHECK: SAS checks this is its own event address. Used when closing.
    pub sas_event_authority: UncheckedAccount<'info>,

    /// CHECK: Must be the Solana Attestation Service program.
    #[account(address = sas::SAS_PROGRAM_ID @ AltheaError::WrongSasAccount)]
    pub sas_program: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

/// Accounts for revoking or reinstating one attestation.
#[derive(Accounts)]
#[instruction(dapp_id: [u8; 32])]
pub struct ChangeRevocation<'info> {
    #[account(
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = authority @ AltheaError::Unauthorized
    )]
    pub config: Box<Account<'info, ProgramConfig>>,
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [ATTESTATION_SEED, wallet.key().as_ref(), dapp_id.as_ref()],
        bump = attestation_record.bump
    )]
    pub attestation_record: Box<Account<'info, AttestationRecord>>,

    /// CHECK: The attested wallet. It only receives the SAS rent refund; its
    /// address is tied to the attestation record through the seeds above.
    #[account(mut)]
    pub wallet: UncheckedAccount<'info>,

    /// CHECK: The address this program signs SAS calls with. Verified by seeds.
    #[account(seeds = [SAS_AUTHORITY_SEED], bump = config.sas_authority_bump)]
    pub sas_authority: UncheckedAccount<'info>,

    /// CHECK: Must be the credential named in the config.
    #[account(address = config.sas_credential @ AltheaError::WrongSasAccount)]
    pub sas_credential: UncheckedAccount<'info>,

    /// CHECK: SAS checks that this attestation belongs to the credential.
    #[account(mut)]
    pub sas_attestation: UncheckedAccount<'info>,

    /// CHECK: SAS checks this is its own event address.
    pub sas_event_authority: UncheckedAccount<'info>,

    /// CHECK: Must be the Solana Attestation Service program.
    #[account(address = sas::SAS_PROGRAM_ID @ AltheaError::WrongSasAccount)]
    pub sas_program: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

// ── Events ──────────────────────────────────────────────────────────────────

#[event]
pub struct Attested {
    pub wallet: Pubkey,
    pub dapp_id: [u8; 32],
    pub issued_at: i64,
    pub expires_at: i64,
    pub renewed: bool,
}

#[event]
pub struct Revoked {
    pub wallet: Pubkey,
    pub dapp_id: [u8; 32],
}

#[event]
pub struct Reinstated {
    pub wallet: Pubkey,
    pub dapp_id: [u8; 32],
}

#[event]
pub struct IssuerKeyChanged {
    pub issuer_ax: [u8; 32],
    pub issuer_ay: [u8; 32],
}
