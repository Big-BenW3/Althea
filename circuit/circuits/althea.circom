pragma circom 2.1.6;

include "../node_modules/circomlib/circuits/poseidon.circom";
include "../node_modules/circomlib/circuits/comparators.circom";
include "../node_modules/circomlib/circuits/bitify.circom";
include "../node_modules/circomlib/circuits/eddsaposeidon.circom";

/*
 * AltheaIdentity
 * --------------
 * Proves, without revealing the credential, that the prover holds a
 * credential that
 *
 *   1. was signed by the Althea issuer (EdDSA over BabyJubJub, Poseidon hash),
 *   2. is for an identity document of an accepted type (1 = NIN, 2 = BVN),
 *   3. belongs to someone aged 18 or over,
 *   4. was issued at the public time `issuedAt`,
 *
 * and binds the proof to one Solana wallet so nobody else can reuse it.
 *
 * Every check is a HARD constraint. There is no "valid" flag to inspect:
 * if any check fails, no witness exists and no proof can be produced.
 * A proof that verifies therefore means all checks passed.
 *
 * Public signals, in the order snarkjs emits them (outputs first, then
 * public inputs). The on-chain program rebuilds this exact list:
 *
 *   [0] nullifier   one fixed value per identity document
 *   [1] issuerAx    issuer public key, x
 *   [2] issuerAy    issuer public key, y
 *   [3] walletHi    first 16 bytes of the wallet address, as an integer
 *   [4] walletLo    last 16 bytes of the wallet address, as an integer
 *   [5] issuedAt    when the issuer confirmed the identity (Unix seconds)
 *
 * issuedAt is public so the program can refuse stale credentials. The issuer
 * signs it, so a holder cannot pretend a credential is newer than it is.
 * That is what forces a fresh identity check every time an attestation is
 * created or renewed: an old credential no longer produces an acceptable proof.
 *
 * The domain tags below must match backend/src/constants.ts.
 */
template AltheaIdentity() {
    // Domain tags keep the two Poseidon uses from ever colliding.
    var DOMAIN_CREDENTIAL = 1095517251; // "ALTC"
    var DOMAIN_NULLIFIER  = 1095517262; // "ALTN"

    // ── Private inputs: the credential. These never leave the device. ──
    signal input idHash;  // Poseidon(id number, id type, issuer pepper), made by the issuer
    signal input idType;  // 1 = NIN, 2 = BVN
    signal input age;     // whole years, from the identity provider's record
    signal input sigR8x;  // issuer signature, point R, x
    signal input sigR8y;  // issuer signature, point R, y
    signal input sigS;    // issuer signature, scalar S

    // ── Public inputs ──────────────────────────────────────────────────
    signal input issuerAx;
    signal input issuerAy;
    signal input walletHi;
    signal input walletLo;
    signal input issuedAt; // Unix seconds, signed by the issuer

    // ── Public output ──────────────────────────────────────────────────
    signal output nullifier;

    // 1. The id type is exactly 1 or 2.
    (idType - 1) * (idType - 2) === 0;

    // 2. Age is at least 18. Age is first forced into 8 bits, because the
    //    comparator is only sound for inputs that fit its bit width.
    component ageBits = Num2Bits(8);
    ageBits.in <== age;

    component isAdult = GreaterEqThan(8);
    isAdult.in[0] <== age;
    isAdult.in[1] <== 18;
    isAdult.out === 1;

    // 3. The issuer signed exactly these four values and the issue time.
    component message = Poseidon(5);
    message.inputs[0] <== DOMAIN_CREDENTIAL;
    message.inputs[1] <== idHash;
    message.inputs[2] <== idType;
    message.inputs[3] <== age;
    message.inputs[4] <== issuedAt;

    component signature = EdDSAPoseidonVerifier();
    signature.enabled <== 1;
    signature.Ax  <== issuerAx;
    signature.Ay  <== issuerAy;
    signature.R8x <== sigR8x;
    signature.R8y <== sigR8y;
    signature.S   <== sigS;
    signature.M   <== message.out;

    // 4. The nullifier depends only on the identity, never on the wallet or
    //    the signature, so the same document always yields the same value.
    //    The chain uses it to tie one identity to one wallet.
    component nullifierHash = Poseidon(2);
    nullifierHash.inputs[0] <== DOMAIN_NULLIFIER;
    nullifierHash.inputs[1] <== idHash;
    nullifier <== nullifierHash.out;

    // 5. Wallet binding. Public inputs are already part of the proof; these
    //    two constraints only make sure the compiler keeps the signals.
    signal walletHiSquared;
    signal walletLoSquared;
    walletHiSquared <== walletHi * walletHi;
    walletLoSquared <== walletLo * walletLo;
}

component main { public [issuerAx, issuerAy, walletHi, walletLo, issuedAt] } = AltheaIdentity();
