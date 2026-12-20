import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { it } from 'node:test';
import { Keypair, type Connection, type Transaction } from '@solana/web3.js';
import { createAlthea } from '../src/client.js';
import { concat, toBytes32, u32le, walletLimbs } from '../src/encoding.js';
import type { IdentityProof } from '../src/types.js';

function fixture(options:{confirmationError?:unknown;rejectSigning?:boolean;fetch?:typeof fetch}={}){
  const wallet=Keypair.generate();
  const key=wallet.publicKey.toBytes();
  const config=Buffer.from(concat(createHash('sha256').update('account:ProgramConfig').digest().subarray(0,8),key,toBytes32(2n),toBytes32(3n),key,key,u32le(60),u32le(1800),Uint8Array.from([254,253])));
  const connection={
    async getAccountInfo(){return{data:config};},
    async getLatestBlockhash(){return{blockhash:wallet.publicKey.toBase58(),lastValidBlockHeight:1000};},
    async sendRawTransaction(){return'test-signature';},
    async confirmTransaction(){return{context:{slot:1},value:{err:options.confirmationError??null}};},
  }as unknown as Connection;
  const limbs=walletLimbs(wallet.publicKey);
  // These encoding fixtures are only sent to a mock RPC, never a program.
  const proof:IdentityProof={proof:{pi_a:['1','2','1'],pi_b:[['3','4'],['5','6'],['1','0']],pi_c:['7','8','1']},publicSignals:['123','2','3',String(limbs.hi),String(limbs.lo),String(Math.floor(Date.now()/1000))]};
  const signer={publicKey:wallet.publicKey,async signTransaction<T extends Transaction>(transaction:T):Promise<T>{if(options.rejectSigning)throw new Error('User rejected request');transaction.partialSign(wallet);return transaction;}};
  const client=createAlthea({backendUrl:'https://issuer.test',connection,artifacts:{wasm:'unused',zkey:'unused',verificationKey:{}},fetch:options.fetch});
  return{client,proof,signer};
}

it('returns a submission result only when confirmation succeeds',async()=>{
  const {client,proof,signer}=fixture();
  assert.equal((await client.submitProof(proof,signer)).signature,'test-signature');
});
it('reports a known program error returned by transaction confirmation',async()=>{
  const {client,proof,signer}=fixture({confirmationError:{InstructionError:[1,{Custom:6008}]}});
  await assert.rejects(client.submitProof(proof,signer),{code:'credential_too_old'});
});
it('reports an unrecognized failed confirmation rather than success',async()=>{
  const {client,proof,signer}=fixture({confirmationError:'BlockhashNotFound'});
  await assert.rejects(client.submitProof(proof,signer),{code:'transaction_failed'});
});
it('gives a readable wallet-signing error',async()=>{
  const {client,proof,signer}=fixture({rejectSigning:true});
  await assert.rejects(client.submitProof(proof,signer),(error:any)=>error.code==='transaction_failed'&&/wallet.*sign/i.test(error.message));
});
it('gives a readable backend connection error',async()=>{
  const {client}=fixture({fetch:async()=>{throw new TypeError('fetch failed');}});
  await assert.rejects(client.getIssuerKey(),(error:any)=>error.code==='backend_unavailable'&&/reach|connection/i.test(error.message));
});
it('gives a readable error for a successful non-JSON backend response',async()=>{
  const {client}=fixture({fetch:async()=>new Response('not JSON',{status:200})});
  await assert.rejects(client.verifyIdentity({idType:'NIN',idNumber:'70123456789',dob:'1982-01-01'}),(error:any)=>error.code==='backend_unavailable'&&/response/i.test(error.message));
});
it('rejects a successful response that contains no usable credential',async()=>{
  const {client}=fixture({fetch:async()=>Response.json({credential:null})});
  await assert.rejects(client.verifyIdentity({idType:'NIN',idNumber:'70123456789',dob:'1982-01-01'}),{code:'backend_unavailable'});
});
it('preserves useful validation and provider-unavailable messages',async()=>{
  for(const item of [
    {status:400,error:'invalid_request',message:'Check the 11-digit ID number.',code:'invalid_input'},
    {status:503,error:'provider_unavailable',message:'The verification service is temporarily unavailable. Please try again.',code:'backend_unavailable'},
  ]){
    const {client}=fixture({fetch:async()=>Response.json({error:item.error,message:item.message},{status:item.status})});
    await assert.rejects(client.verifyIdentity({idType:'NIN',idNumber:'70123456789',dob:'1982-01-01'}),(error:any)=>error.code===item.code&&error.message===item.message);
  }
});
