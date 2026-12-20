/** HTTP issuance through the SDK, current circuit, local programs, and status reads. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Transaction, type Connection, type PublicKey } from '@solana/web3.js';
import { createApp } from '../../backend/src/app.js';
import { MockProvider } from '../../backend/src/providers/mock.js';
import { createAlthea } from '../src/client.js';
import { revokeAttestationInstruction, reinstateAttestationInstruction } from '../src/instructions.js';
import { terminateProver } from '../src/prove.js';
import { accountData, advanceClock, ALTHEA_PROGRAM_ID, deploy, failed, send } from './harness.js';

it('connects HTTP issuance, SDK proving/submission, SAS reads, expiry, renewal, and revocation locally', async (t) => {
  const deployment = await deploy();
  const { svm } = deployment;
  const wallet = deployment.wallet();
  const seconds = () => Number(svm.getClock().unixTimestamp);
  t.mock.method(Date, 'now', () => seconds() * 1000);
  const server = createServer(createApp({
    issuer: deployment.issuer,
    provider: new MockProvider(),
    now: () => new Date(seconds() * 1000),
  }));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await terminateProver();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');

  // This adapter replaces external RPC transport only. Signed transaction bytes
  // execute in LiteSVM against the real Althea and SAS fixture binaries.
  const connection = {
    async getAccountInfo(key: PublicKey) {
      const data = accountData(svm, key);
      return data === null ? null : { data: Buffer.from(data) };
    },
    async getLatestBlockhash() {
      svm.expireBlockhash();
      return { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 1_000_000 };
    },
    async sendRawTransaction(bytes: Uint8Array) {
      const transaction = Transaction.from(bytes);
      const result = svm.sendTransaction({
        messageBytes: transaction.serializeMessage(),
        signatures: Object.fromEntries(transaction.signatures.map(({ publicKey, signature }) => [publicKey.toBase58(), signature])),
      } as never);
      if (failed(result)) {
        throw Object.assign(new Error('Local transaction failed'), { logs: result.meta().logs() });
      }
      return 'local-litesvm-signature';
    },
    async confirmTransaction() {
      return { context: { slot: 10 }, value: { err: null } };
    },
  } as unknown as Connection;
  const client = createAlthea({
    backendUrl: `http://127.0.0.1:${address.port}`,
    connection,
    programId: ALTHEA_PROGRAM_ID,
    artifacts: {
      ...deployment.artifacts,
      wasm: fileURLToPath(new URL('../../circuit/build/althea_js/althea.wasm', import.meta.url)),
    },
  });
  const signer = {
    publicKey: wallet.publicKey,
    async signTransaction<T extends Transaction>(transaction: T): Promise<T> {
      transaction.partialSign(wallet);
      return transaction;
    },
  };
  const dappId = deployment.admin.publicKey;
  const identity = { idType: 'NIN' as const, idNumber: '12345678901', dob: '2000-01-01' };
  assert.deepEqual(await client.getIssuerKey(), deployment.issuer.publicKey);
  assert.equal((await client.checkAttestation(wallet.publicKey, { dappId })).reason, 'not_found');
  await assert.rejects(client.verifyIdentity({ ...identity, idNumber: '00000000000' }), { code: 'identity_not_confirmed' });

  const credential = await client.verifyIdentity(identity);
  assert.equal(credential.issuedAt, seconds());
  assert.equal(Object.hasOwn(credential, 'idNumber'), false);
  const proof = await client.generateProof(credential, wallet.publicKey);
  assert.equal(await client.verifyProof(proof), true);
  await client.submitProof(proof, signer, { dappId });
  assert.equal((await client.checkAttestation(wallet.publicKey, { dappId })).verified, true);
  assert.equal((await client.checkSasAttestation(wallet.publicKey, { dappId })).verified, true);

  advanceClock(svm, 60 * 86_400);
  assert.equal((await client.checkAttestation(wallet.publicKey, { dappId })).reason, 'expired');
  assert.equal((await client.checkSasAttestation(wallet.publicKey, { dappId })).verified, false);
  await assert.rejects(client.buildVerifyTransaction(proof, wallet.publicKey, { dappId }), { code: 'credential_too_old' });
  const renewed = await client.verifyIdentity(identity);
  const renewedProof = await client.generateProof(renewed, wallet.publicKey);
  await client.submitProof(renewedProof, signer, { dappId });
  assert.equal((await client.checkAttestation(wallet.publicKey, { dappId })).issueCount, 2);
  assert.equal((await client.checkSasAttestation(wallet.publicKey, { dappId })).verified, true);

  const revoked = send(svm, [revokeAttestationInstruction({
    authority: deployment.admin.publicKey, wallet: wallet.publicKey,
    sasCredential: deployment.sasCredential, sasSchema: deployment.sasSchema,
    dappId, programId: ALTHEA_PROGRAM_ID,
  })], [deployment.admin]);
  assert.equal(failed(revoked), false);
  assert.equal((await client.checkAttestation(wallet.publicKey, { dappId })).reason, 'revoked');
  assert.equal((await client.checkSasAttestation(wallet.publicKey, { dappId })).verified, false);
  const reinstated = send(svm, [reinstateAttestationInstruction({
    authority: deployment.admin.publicKey, wallet: wallet.publicKey, dappId,
    sasCredential: deployment.sasCredential, sasSchema: deployment.sasSchema,
    programId: ALTHEA_PROGRAM_ID,
  })], [deployment.admin]);
  assert.equal(failed(reinstated), false);
  assert.equal((await client.checkAttestation(wallet.publicKey, { dappId })).verified, false);
  await client.submitProof(renewedProof, signer, { dappId });
  assert.equal((await client.checkAttestation(wallet.publicKey, { dappId })).issueCount, 3);
  assert.equal((await client.checkSasAttestation(wallet.publicKey, { dappId })).verified, true);
  client.wipeCredential(credential);
  client.wipeCredential(renewed);
  assert.equal(renewed.idHash, '0');
});
