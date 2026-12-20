#!/usr/bin/env bash
#
# Compiles the circuit and produces the proving and verification keys.
#
#   build/althea_js/althea.wasm   witness generator  (shipped in the SDK)
#   build/althea.zkey             proving key        (shipped in the SDK)
#   build/verification_key.json   verification key   (baked into the program)
#
# DEVELOPMENT ONLY. The Powers of Tau file is generated here by a single
# party, so whoever runs this script could forge proofs. Before mainnet,
# replace the "powers of tau" step with a public ceremony file (for example
# the Hermez ceremony, powersOfTau28_hez_final_14.ptau) and run a
# multi-party phase 2. Any change to the keys means rebuilding the program,
# because the verification key is compiled into it.
#
set -euo pipefail
cd "$(dirname "$0")/.."

POWER=14            # 2^14 = 16384 constraints; the circuit needs about 9400
BUILD=build
PTAU=$BUILD/pot${POWER}_final.ptau

mkdir -p "$BUILD"

echo "1/4 Compiling circuit"
pnpm run compile

if [ ! -f "$PTAU" ]; then
  echo "2/4 Generating development Powers of Tau (takes a few minutes)"
  pnpm exec snarkjs powersoftau new bn128 $POWER "$BUILD/pot_0.ptau"
  pnpm exec snarkjs powersoftau contribute "$BUILD/pot_0.ptau" "$BUILD/pot_1.ptau" \
    --name="althea-dev" -e="$(head -c 64 /dev/urandom | base64)"
  pnpm exec snarkjs powersoftau prepare phase2 "$BUILD/pot_1.ptau" "$PTAU"
  rm -f "$BUILD/pot_0.ptau" "$BUILD/pot_1.ptau"
else
  echo "2/4 Reusing $PTAU"
fi

echo "3/4 Circuit-specific setup"
pnpm exec snarkjs groth16 setup "$BUILD/althea.r1cs" "$PTAU" "$BUILD/althea_0.zkey"
pnpm exec snarkjs zkey contribute "$BUILD/althea_0.zkey" "$BUILD/althea.zkey" \
  --name="althea-dev" -e="$(head -c 64 /dev/urandom | base64)"
rm -f "$BUILD/althea_0.zkey"

echo "4/4 Exporting verification key"
pnpm exec snarkjs zkey export verificationkey "$BUILD/althea.zkey" "$BUILD/verification_key.json"

echo "Done. Next: pnpm test, then pnpm run export (copies keys to the SDK and program)."
