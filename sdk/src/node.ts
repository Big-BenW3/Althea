/**
 * Node-only helpers. A browser app never imports this file: it serves the
 * circuit files over HTTP and passes their URLs to `createAlthea`.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CircuitArtifacts } from "./types.js";

/**
 * Loads the three circuit files from a directory.
 *
 * The directory is the one `circuit/scripts/export.sh` writes to, which is
 * `sdk/artifacts/` by default. The wasm and zkey are passed on as paths,
 * because snarkjs streams them itself.
 */
export async function loadArtifacts(directory: string): Promise<CircuitArtifacts> {
  const verificationKey = JSON.parse(
    await readFile(join(directory, "verification_key.json"), "utf8"),
  ) as object;

  return {
    wasm: join(directory, "althea.wasm"),
    zkey: join(directory, "althea.zkey"),
    verificationKey,
  };
}
