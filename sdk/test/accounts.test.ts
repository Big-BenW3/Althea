import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { it } from 'node:test';
import {
  decodeProgramConfig, decodeNullifierRecord, decodeAttestationRecord,
  decodeSasAttestation, decodeAltheaSasData, decodeSasSchema, decodeSasCredential,
} from '../src/accounts.js';

const u32 = (n: number) => { const b=Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const i64 = (n: bigint) => { const b=Buffer.alloc(8); b.writeBigInt64LE(n); return b; };
const text = (s: string) => { const b=Buffer.from(s); return Buffer.concat([u32(b.length),b]); };
const key = (n: number) => Buffer.alloc(32,n);
const tag = (name: string) => createHash('sha256').update(`account:${name}`).digest().subarray(0,8);
const time = 1_800_000_000n;

// RPC returns Buffer, which overrides Uint8Array.slice with a view. Put the
// fixture inside a larger allocation so ignoring byteOffset always fails.
function views(data: Buffer): Uint8Array[] {
  const padded=Buffer.alloc(data.length+32,0xa5);
  data.copy(padded,16);
  const buffer=padded.subarray(16,16+data.length);
  return [buffer,new Uint8Array(buffer.buffer,buffer.byteOffset,buffer.byteLength)];
}

it('decodes config policy numbers from RPC Buffer and Uint8Array views', () => {
  const fixture=Buffer.concat([tag('ProgramConfig'),key(1),key(2),key(3),key(4),key(5),u32(60),u32(1800),Buffer.from([254,253])]);
  for(const data of views(fixture)) {
    const result=decodeProgramConfig(data);
    assert.equal(result.validityDays,60);
    assert.equal(result.credentialMaxAgeSecs,1800);
    assert.equal(result.bump,254);
  }
});

it('decodes nullifier timestamps from RPC Buffer and Uint8Array views', () => {
  const fixture=Buffer.concat([tag('NullifierRecord'),key(1),i64(time),Buffer.from([254])]);
  for(const data of views(fixture)) assert.equal(decodeNullifierRecord(data).firstVerifiedAt.getTime(),Number(time)*1000);
});

it('decodes attestation times and counters from RPC Buffer and Uint8Array views', () => {
  const fixture=Buffer.concat([tag('AttestationRecord'),key(1),key(2),i64(time),i64(time+3600n),Buffer.from([1]),u32(7),Buffer.from([254])]);
  for(const data of views(fixture)) {
    const result=decodeAttestationRecord(data);
    assert.equal(result.issuedAt.getTime(),Number(time)*1000);
    assert.equal(result.expiresAt?.getTime(),Number(time+3600n)*1000);
    assert.equal(result.revoked,true);
    assert.equal(result.issueCount,7);
  }
});

it('decodes SAS payload lengths and times from RPC Buffer and Uint8Array views', () => {
  const payload=Buffer.concat([Buffer.from([1]),u32(32),key(6),i64(time)]);
  const fixture=Buffer.concat([Buffer.from([2]),key(1),key(2),key(3),u32(payload.length),payload,key(4),i64(time+3600n),key(5)]);
  for(const data of views(fixture)) {
    const result=decodeSasAttestation(data);
    assert.equal(result.expiry?.getTime(),Number(time+3600n)*1000);
    const decoded=decodeAltheaSasData(result.data);
    assert.equal(decoded.version,1);
    assert.deepEqual(Array.from(decoded.dappId),Array.from(key(6)));
    assert.equal(decoded.issuedAt.getTime(),Number(time)*1000);
  }
});

it('decodes SAS schema vectors from RPC Buffer and Uint8Array views', () => {
  const names=Buffer.concat([text('version'),text('dapp_id'),text('issued_at')]);
  const fixture=Buffer.concat([Buffer.from([1]),key(1),text('adult'),text('check'),u32(3),Buffer.from([0,13,8]),u32(names.length),names,Buffer.from([0,1])]);
  for(const data of views(fixture)) {
    const result=decodeSasSchema(data);
    assert.equal(result.name,'adult');
    assert.deepEqual(result.fieldNames,['version','dapp_id','issued_at']);
    assert.equal(result.isPaused,false);
    assert.equal(result.version,1);
  }
});

it('decodes SAS authorized signer vectors from RPC Buffer and Uint8Array views', () => {
  const fixture=Buffer.concat([Buffer.from([0]),key(1),text('Althea'),u32(2),key(2),key(3)]);
  for(const data of views(fixture)) {
    const result=decodeSasCredential(data);
    assert.equal(result.name,'Althea');
    assert.equal(result.authorizedSigners.length,2);
    assert.deepEqual(Array.from(result.authorizedSigners[1]!.toBytes()),Array.from(key(3)));
  }
});
