/** Run WASI Circom from the workspace root so pnpm links stay inside its cwd. */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
mkdirSync(resolve(root, 'circuit/build'), { recursive: true });
const result = spawnSync(process.execPath, [
  require.resolve('circom2/cli.js'),
  'circuit/circuits/althea.circom', '--r1cs', '--wasm', '--sym', '-o', 'circuit/build',
], { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
