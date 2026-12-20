//! Accounts the program owns.

use anchor_lang::prelude::*;

/// Seed of the single [`ProgramConfig`] account.
pub const CONFIG_SEED: &[u8] = b"config";
/// Seed prefix of a [`NullifierRecord`]: `["nullifier", nullifier]`.
pub const NULLIFIER_SEED: &[u8] = b"nullifier";
/// Seed prefix of an [`AttestationRecord`]: `["attestation", wallet, dapp_id]`.
pub const ATTESTATION_SEED: &[u8] = b"attestation";
/// Seed of the address this program signs with when it calls the Solana
/// Attestation Service. It holds no data; it exists only as a signer.
pub const SAS_AUTHORITY_SEED: &[u8] = b"sas-authority";

/// Protocol-wide settings. One per deployment.
#[account]
#[derive(InitSpace)]
pub struct ProgramConfig {
    /// May change settings and revoke attestations.
    pub authority: Pubkey,
    /// Issuer public key, x coordinate, 32 bytes big-endian. Every proof is
    /// checked against this key, so only credentials signed by the Althea
    /// backend can produce an attestation.
    pub issuer_ax: [u8; 32],
    /// Issuer public key, y coordinate, 32 bytes big-endian.
    pub issuer_ay: [u8; 32],
    /// Althea's credential account in the Solana Attestation Service.
    pub sas_credential: Pubkey,
    /// Althea's schema account in the Solana Attestation Service.
    pub sas_schema: Pubkey,
    /// How long an attestation lasts, in days. Set by the authority, never by
    /// the user or the dApp: whoever submits a proof cannot choose their own
    /// expiry. When it runs out the wallet must verify again, which needs a
    /// fresh credential and therefore a fresh identity check.
    pub validity_days: u32,
    /// How old a credential may be when its proof is submitted, in seconds.
    /// The credential's issue time is signed by the issuer, so this bounds how
    /// long ago the identity provider last confirmed the person.
    pub credential_max_age_secs: u32,
    pub bump: u8,
    /// Bump of the [`SAS_AUTHORITY_SEED`] address.
    pub sas_authority_bump: u8,
}

/// Ties one identity to one wallet, permanently.
///
/// The address is derived from the nullifier, and a person's nullifier never
/// changes. The first wallet to prove an identity is recorded here; a proof
/// for the same identity from any other wallet is rejected.
#[account]
#[derive(InitSpace)]
pub struct NullifierRecord {
    /// The only wallet allowed to use this identity. All zeros means the
    /// record was created in the current instruction and is not yet claimed.
    pub wallet: Pubkey,
    /// When the identity was first proven (Unix seconds).
    pub first_verified_at: i64,
    pub bump: u8,
}

/// A wallet's verified status for one dApp. This is what dApps read.
///
/// An attestation is valid when the account exists, `revoked` is false, and
/// `expires_at` is zero or still in the future. It holds no personal data.
#[account]
#[derive(InitSpace)]
pub struct AttestationRecord {
    pub wallet: Pubkey,
    /// Which dApp this attestation is for. 32 zero bytes means "any dApp".
    pub dapp_id: [u8; 32],
    /// When the latest proof was accepted (Unix seconds).
    pub issued_at: i64,
    /// When the attestation stops being valid (Unix seconds). Zero = never.
    pub expires_at: i64,
    /// Set by the authority. A revoked attestation cannot be renewed.
    pub revoked: bool,
    /// How many proofs have been accepted for this wallet and dApp. Zero
    /// means the record was created in the current instruction.
    pub issue_count: u32,
    pub bump: u8,
}

impl AttestationRecord {
    /// The rule every reader should apply.
    pub fn is_valid(&self, now: i64) -> bool {
        self.issue_count > 0 && !self.revoked && (self.expires_at == 0 || now < self.expires_at)
    }
}
