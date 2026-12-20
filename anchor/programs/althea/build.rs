//! Turns the circuit's verification key (JSON from snarkjs) into Rust
//! constants at build time, so the key the program checks proofs against is
//! always the one in `keys/`.
//!
//! Inputs, both written by `circuit/scripts/export.sh`:
//!   keys/verification_key.json
//!   keys/althea.zkey.sha256     hash of the proving key this key pairs with

use groth16_solana::vk::{
    circom::generate_vk_file,
    setup::{ProvingKeySource, SetupKind},
};
use std::{env, fs, path::PathBuf};

fn main() {
    println!("cargo:rerun-if-changed=keys/verification_key.json");
    println!("cargo:rerun-if-changed=keys/althea.zkey.sha256");

    // A development key is only accepted when the crate feature admits it.
    let setup = if env::var_os("CARGO_FEATURE_INSECURE_TEST_SETUP").is_some() {
        SetupKind::InsecureTest
    } else {
        SetupKind::Production
    };

    let hash_hex = fs::read_to_string("keys/althea.zkey.sha256")
        .expect("keys/althea.zkey.sha256 is missing; run `npm run export` in circuit/");
    let hash = parse_sha256(hash_hex.trim());

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR is set by cargo"));
    generate_vk_file(
        "keys/verification_key.json",
        &out_dir,
        "verifying_key.rs",
        setup,
        ProvingKeySource::Sha256(hash),
    )
    .expect("could not convert keys/verification_key.json");
}

/// Parses 64 hex characters into 32 bytes.
fn parse_sha256(hex: &str) -> [u8; 32] {
    assert_eq!(hex.len(), 64, "althea.zkey.sha256 must hold 64 hex characters");
    let mut bytes = [0u8; 32];
    for (i, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16)
            .expect("althea.zkey.sha256 must be hexadecimal");
    }
    bytes
}
