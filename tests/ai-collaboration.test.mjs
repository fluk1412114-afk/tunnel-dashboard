import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAICollaboration} from '../ai-collaboration.mjs';

const keyA='11111111-1111-4111-8111-111111111111';
const keyB='22222222-2222-4222-8222-222222222222';
async function harness(t){
 const dir=await mkdtemp(path.join(os.tmpdir(),'td-ai-collab-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 return createAICollaboration({file:path.join(dir,'agents.json'),resolveKey:async id=>id===keyA?'test-secret-a':id===keyB?'test-secret-b':''});
}

test('AI collaboration validates provider URLs and required agent fields',async t=>{
 const api=await harness(t);
 await assert.rejects(api.add({name:'Bad URL',model:'model',baseUrl:'http://example.com/v1'}),/HTTPS/);
 await assert.rejects(api.add({name:'Credentials in URL',model:'model',baseUrl:'https://user:pass@example.com/v1'}),/HTTPS/);
 await assert.rejects(api.add({name:'',model:'model',baseUrl:'https://api.example.com/v1'}),/required/);
});

test('AI collaboration stores agent metadata without exposing API keys',async t=>{
 const api=await harness(t);
 const added=await api.add({name:'Primary',model:'model-a',baseUrl:'https://api.example.com/v1',keyId:keyA});
 assert.equal(added.keyConfigured,true);
 const [saved]=await api.list();
 assert.equal(saved.name,'Primary');
 assert.equal(saved.keyConfigured,true);
 assert.equal(Object.hasOwn(saved,'keyId'),false);
 assert.equal(Object.hasOwn(saved,'apiKey'),false);
});

test('AI collaboration limits the roster to eight agents',async t=>{
 const api=await harness(t);
 for(let i=0;i<8;i++)await api.add({name:'Agent '+i,model:'model-'+i,baseUrl:'https://api.example.com/v1'});
 await assert.rejects(api.add({name:'Agent 9',model:'model-9',baseUrl:'https://api.example.com/v1'}),/maximum of 8/);
});

test('AI collaboration runs at most two agents and returns their responses in order',async t=>{
 const api=await harness(t);
 for(const [i,keyId] of [[1,keyA],[2,keyB],[3,'']])await api.add({name:'Agent '+i,model:'model-'+i,baseUrl:'https://api.example.com/v1',keyId});
 const originalFetch=globalThis.fetch;const calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url,options});return {ok:true,status:200,json:async()=>({choices:[{message:{content:'response-'+calls.length}}]})};};
 try{
  const result=await api.collaborate({prompt:'Review this change'});
  assert.equal(calls.length,2);
  assert.equal(result.rounds,2);
  assert.deepEqual(result.transcript.map(item=>item.content),['response-1','response-2']);
  assert.equal(calls[0].options.headers.Authorization,'Bearer test-secret-a');
  assert.equal(calls[1].options.headers.Authorization,'Bearer test-secret-b');
 }finally{globalThis.fetch=originalFetch;}
});

test('AI collaboration removes an agent and returns only its key reference for caller cleanup',async t=>{
 const api=await harness(t);
 const added=await api.add({name:'Remove me',model:'model-a',baseUrl:'https://api.example.com/v1',keyId:keyA});
 assert.deepEqual(await api.remove(added.id),{deleted:true,keyId:keyA});
 assert.deepEqual(await api.list(),[]);
 assert.equal(await api.remove(added.id),null);
});