/** Opt-in external Dojah sandbox test; all Solana execution stays in LiteSVM. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Transaction, type Connection, type PublicKey } from '@solana/web3.js';
import { createApp } from '../../backend/src/app.js';
import { loadConfig } from '../../backend/src/config.js';
import { Issuer } from '../../backend/src/crypto.js';
import { DojahProvider } from '../../backend/src/providers/dojah.js';
import { createAlthea } from '../src/client.js';
import { AltheaError, type AltheaErrorCode } from '../src/errors.js';
import { setIssuerKeyInstruction } from '../src/instructions.js';
import { terminateProver } from '../src/prove.js';
import type { IdentityDetails, IdentityProof } from '../src/types.js';
import { accountData, ALTHEA_PROGRAM_ID, deploy, failed, send, setClockTime } from '../test/harness.js';

if(process.env.ALTHEA_DOJAH_SANDBOX_TEST!=='1')throw new Error('Set ALTHEA_DOJAH_SANDBOX_TEST=1 to authorize sandbox API calls.');
const SANDBOX='https://sandbox.dojah.io';
const report: { sandboxOnly: boolean; solanaRuntime: string; stages: {name:string;status:string;code?:string;message?:string}[];providerResponses:{path:string;httpStatus:number}[];secretValuesPrinted:boolean }={sandboxOnly:true,solanaRuntime:'LiteSVM',stages:[],providerResponses:[],secretValuesPrinted:false};
let stage='configuration';
let server: ReturnType<typeof createServer> | undefined;
const passed=(name:string)=>report.stages.push({name,status:'passed'});
async function expectError(name:string,code:AltheaErrorCode,action:()=>Promise<unknown>){
  stage=name;
  try{await action();throw new Error('Expected operation to fail');}
  catch(error){
    if(!(error instanceof AltheaError)||error.code!==code)throw error;
    assert.ok(error.message.length>15);
    report.stages.push({name,status:'passed',code:error.code,message:error.message});
  }
}

try {
  const config=loadConfig({...process.env,IDENTITY_PROVIDER:'dojah',DOJAH_BASE_URL:SANDBOX});
  const issuer=await Issuer.create(config.issuerPrivateKey,config.idHashPepper);
  const providerFetch:typeof fetch=async(input,init)=>{
    const url=new URL(String(input));
    if(url.origin!==SANDBOX)throw new Error('Sandbox-only origin guard rejected request');
    const response=await fetch(input,{...init,redirect:'error'});
    report.providerResponses.push({path:url.pathname,httpStatus:response.status});
    return response;
  };
  const provider=new DojahProvider(SANDBOX,config.dojah.appId,config.dojah.secretKey,providerFetch);
  stage='local program setup';
  const deployment=await deploy();
  const {svm,admin}=deployment;
  setClockTime(svm,BigInt(Math.floor(Date.now()/1000)));
  const configured=send(svm,[setIssuerKeyInstruction({authority:admin.publicKey,issuerAx:issuer.publicKey.Ax,issuerAy:issuer.publicKey.Ay,programId:ALTHEA_PROGRAM_ID})],[admin]);
  assert.equal(failed(configured),false);
  passed('Local Althea/SAS programs trust the configured issuer');
  server=createServer(createApp({issuer,provider,rateLimitPerMinute:20}));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  assert.ok(address&&typeof address!=='string');
  const connection={
    async getAccountInfo(key:PublicKey){const data=accountData(svm,key);return data===null?null:{data:Buffer.from(data)};},
    async getLatestBlockhash(){svm.expireBlockhash();return{blockhash:svm.latestBlockhash(),lastValidBlockHeight:1_000_000};},
    async sendRawTransaction(bytes:Uint8Array){
      setClockTime(svm,BigInt(Math.floor(Date.now()/1000)));
      const transaction=Transaction.from(bytes);
      const result=svm.sendTransaction({messageBytes:transaction.serializeMessage(),signatures:Object.fromEntries(transaction.signatures.map(({publicKey,signature})=>[publicKey.toBase58(),signature]))}as never);
      if(failed(result))throw Object.assign(new Error('Local program rejected transaction'),{logs:result.meta().logs()});
      return'local-sandbox-flow-signature';
    },
    async confirmTransaction(){return{context:{slot:10},value:{err:null}};},
  }as unknown as Connection;
  const client=createAlthea({backendUrl:`http://127.0.0.1:${address.port}`,connection,programId:ALTHEA_PROGRAM_ID,
    artifacts:{...deployment.artifacts,wasm:fileURLToPath(new URL('../../circuit/build/althea_js/althea.wasm',import.meta.url))}});
  stage='issuer endpoint';
  assert.deepEqual(await client.getIssuerKey(),issuer.publicKey);
  passed('Backend issuer endpoint matches local program configuration');
  await expectError('Malformed identity gives a readable validation error','invalid_input',()=>client.verifyIdentity({idType:'NIN',idNumber:'invalid',dob:'1982-01-01'}));
  await expectError('Wrong date of birth gives a readable confirmation error','identity_not_confirmed',()=>client.verifyIdentity({idType:'NIN',idNumber:'70123456789',dob:'1900-01-02'}));
  let firstProof:IdentityProof|undefined;
  let firstWallet:ReturnType<typeof deployment.wallet>|undefined;
  for(const identity of [
    {idType:'NIN',idNumber:'70123456789',dob:'1982-01-01'},
    {idType:'BVN',idNumber:'22222222222',dob:'1997-05-16'},
  ]satisfies IdentityDetails[]){
    stage=identity.idType+' sandbox credential issuance';
    const wallet=deployment.wallet();
    const credential=await client.verifyIdentity(identity);
    assert.equal(Object.hasOwn(credential,'idNumber'),false);
    assert.equal(Object.hasOwn(credential,'dob'),false);
    assert.ok(credential.age>=18);
    passed(identity.idType+': real sandbox response -> backend signed credential');
    stage=identity.idType+' circuit proof';
    const proof=await client.generateProof(credential,wallet.publicKey);
    assert.equal(await client.verifyProof(proof),true);
    passed(identity.idType+': SDK -> current circuit proof -> local proof verification');
    stage=identity.idType+' program/SAS submission';
    await client.submitProof(proof,{publicKey:wallet.publicKey,async signTransaction<T extends Transaction>(transaction:T):Promise<T>{transaction.partialSign(wallet);return transaction;}},{dappId:admin.publicKey});
    assert.equal((await client.checkAttestation(wallet.publicKey,{dappId:admin.publicKey})).verified,true);
    assert.equal((await client.checkSasAttestation(wallet.publicKey,{dappId:admin.publicKey})).verified,true);
    passed(identity.idType+': signed transaction -> Althea verification -> SAS -> SDK verified reads');
    client.wipeCredential(credential);
    if(!firstProof){firstProof=proof;firstWallet=wallet;}
  }
  assert.ok(firstProof&&firstWallet);
  const proof=firstProof,wallet=firstWallet;
  await expectError('Disconnected wallet gives a readable connection error','wallet_mismatch',()=>client.submitProof(proof,{publicKey:null,async signTransaction<T extends Transaction>(transaction:T):Promise<T>{return transaction;}}));
  await expectError('Wrong wallet gives a readable proof binding error','wallet_mismatch',()=>client.buildVerifyTransaction(proof,deployment.wallet().publicKey));
  const oldProof={...proof,publicSignals:[...proof.publicSignals]};
  oldProof.publicSignals[5]=String(Math.floor(Date.now()/1000)-1801);
  await expectError('Expired credential gives a readable re-verification instruction','credential_too_old',()=>client.buildVerifyTransaction(oldProof,wallet.publicKey));
  passed('Sandbox NIN and BVN integration completed without external Solana transactions');
}catch(error){
  report.stages.push({name:stage,status:'failed',code:error instanceof AltheaError?error.code:'integration_check_failed',message:error instanceof AltheaError?error.message:'Integration check failed at this stage; no credential or provider body was logged.'});
  process.exitCode=1;
}finally{
  if(server){server.closeAllConnections();await new Promise<void>(resolve=>server!.close(()=>resolve()));}
  await terminateProver();
  console.log(JSON.stringify(report,null,2));
}
