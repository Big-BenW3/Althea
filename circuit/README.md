# circuit

Component responsibilities and function reference: [docs/components/circuit.md](../docs/components/circuit.md).

Testing: [test plan](../docs/TEST-PLAN.md). Configuration: [environment inventory](../docs/ENVIRONMENT.md).

The zero-knowledge circuit at the centre of Althea. It proves that the holder
of a credential signed by the Althea issuer is 18 or over, and reveals only a
nullifier.

```sh
pnpm install
pnpm run compile   # circom → wasm + r1cs
pnpm run setup     # compile, then a DEVELOPMENT trusted setup
pnpm test          # 11 tests
pnpm run export    # copy artifacts to ../sdk and ../anchor
```

## What it proves

`circuits/althea.circom`, about 9,400 constraints.

Private inputs: `idHash`, `idType`, `age`, and the issuer's signature
(`sigR8x`, `sigR8y`, `sigS`). Public inputs: `issuerAx`, `issuerAy`,
`walletHi`, `walletLo`, `issuedAt`. Output: `nullifier`.

Every check is a hard constraint, so a false statement produces no proof
rather than a proof that says "false":

- `idType` is 1 (NIN) or 2 (BVN);
- `age` fits in 8 bits and is at least 18;
- the issuer signed `Poseidon("ALTC", idHash, idType, age, issuedAt)` — EdDSA
  over BabyJubJub with Poseidon, which is what makes this cheap to verify;
- `nullifier = Poseidon("ALTN", idHash)`.

The wallet is public but otherwise unused, which binds the proof to one
wallet: a proof lifted from someone else's transaction will not verify
against a different signer. It appears in two squaring constraints so the
compiler cannot optimise the signals away.

Public signals come out in this order, and the program depends on it:

```
[nullifier, issuerAx, issuerAy, walletHi, walletLo, issuedAt]
```

`issuedAt` is when the identity provider confirmed the person, in Unix
seconds. It is signed by the issuer and public, so the program can refuse a
stale credential and nobody can make an old one look new. That is what forces
a fresh provider check for every attestation and every renewal.

## The trusted setup

`scripts/setup.sh` runs a **development** setup: it generates its own
randomness, so whoever runs it can forge proofs. It is fine for testing and
for a demo, and unacceptable for real identities. Mainnet needs a multi-party
ceremony, after which the program must be rebuilt with
`--no-default-features` so it refuses an insecure key.

`pnpm run export` copies `althea.wasm` and `althea.zkey` to `../sdk/artifacts`
and the verification key to `../anchor/programs/althea/keys`, where the
program's build script compiles it in. Re-run it after every setup, and
rebuild the program, or the two will disagree and every proof will fail.
