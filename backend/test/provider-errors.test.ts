import assert from 'node:assert/strict';
import {it} from 'node:test';
import {DojahProvider} from '../src/providers/dojah.js';
import {ProviderUnavailableError} from '../src/providers/types.js';
const claim={idType:'NIN' as const,idNumber:'70123456789',dateOfBirth:'1982-01-01'};
function returning(status:number){return new DojahProvider('https://sandbox.dojah.io','synthetic-app','synthetic-secret',async()=>Response.json({error:'not logged'},{status}));}
it('explains Dojah authentication and permission failures without exposing credentials',async()=>{
  for(const [status,pattern] of [[401,/authentication.*check/i],[403,/permission/i]] as const){
    await assert.rejects(returning(status).confirm(claim),(error:unknown)=>error instanceof ProviderUnavailableError&&pattern.test(error.message)&&!error.message.includes('synthetic-secret')&&!error.message.includes(claim.idNumber));
  }
});
it('explains Dojah balance, upstream, rate-limit, and service failures',async()=>{
  for(const [status,pattern] of [[402,/balance/i],[424,/unavailable.*retry/i],[429,/rate limit.*retry/i],[503,/503.*retry/i]] as const){
    await assert.rejects(returning(status).confirm(claim),(error:unknown)=>error instanceof ProviderUnavailableError&&pattern.test(error.message));
  }
});
it('distinguishes timeouts from network failures without leaking identity URLs',async()=>{
  for(const [failure,pattern] of [[new DOMException('URL contains '+claim.idNumber,'TimeoutError'),/timed out/i],[new TypeError('URL contains '+claim.idNumber),/could not reach/i]] as const){
    const provider=new DojahProvider('https://sandbox.dojah.io','synthetic-app','synthetic-secret',async()=>{throw failure;});
    await assert.rejects(provider.confirm(claim),(error:unknown)=>error instanceof ProviderUnavailableError&&pattern.test(error.message)&&!error.message.includes(claim.idNumber));
  }
});
