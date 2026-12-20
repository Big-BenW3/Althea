use anchor_lang::prelude::*;

#[error_code]
pub enum AltheaError {
    #[msg("The zero-knowledge proof is not valid for this wallet and issuer.")]
    InvalidProof,
    #[msg("This identity is already linked to a different wallet.")]
    IdentityBoundToAnotherWallet,
    #[msg("This attestation was revoked and cannot be renewed.")]
    AttestationRevoked,
    #[msg("This attestation is not revoked.")]
    AttestationNotRevoked,
    #[msg("Only the program authority may do this.")]
    Unauthorized,
    #[msg("Only the program's upgrade authority may initialize it.")]
    NotUpgradeAuthority,
    #[msg("The validity period must be between 1 day and the maximum.")]
    ValidityTooLong,
    #[msg("An account passed for the Solana Attestation Service is not the expected one.")]
    WrongSasAccount,
    #[msg("This credential is too old. Verify your identity again to get a fresh one.")]
    CredentialTooOld,
    #[msg("This credential is dated in the future.")]
    CredentialFromFuture,
    #[msg("The credential age limit is outside the allowed range.")]
    InvalidPolicy,
}
