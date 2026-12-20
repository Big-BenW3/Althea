#!/usr/bin/env bash
#
# Copies the built keys to the two places that consume them:
#
#   sdk/artifacts/      althea.wasm, althea.zkey, verification_key.json
#   anchor/.../keys/    verification_key.json, althea.zkey.sha256
#
# The program compiles the verification key into itself, so after running
# this you must rebuild and redeploy the program.
#
set -euo pipefail
cd "$(dirname "$0")/.."

SDK=../sdk/artifacts
PROGRAM=../anchor/programs/althea/keys

for f in build/althea_js/althea.wasm build/althea.zkey build/verification_key.json; do
  [ -f "$f" ] || { echo "Missing $f. Run: pnpm run setup"; exit 1; }
done

mkdir -p "$SDK" "$PROGRAM"
cp build/althea_js/althea.wasm  "$SDK/althea.wasm"
cp build/althea.zkey            "$SDK/althea.zkey"
cp build/verification_key.json  "$SDK/verification_key.json"
cp build/verification_key.json  "$PROGRAM/verification_key.json"

# The program build records which proving key its verification key belongs to.
sha256sum build/althea.zkey | cut -d' ' -f1 > "$PROGRAM/althea.zkey.sha256"

echo "Exported keys to $SDK and $PROGRAM"
