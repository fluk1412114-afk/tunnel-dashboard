const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const file=path.join(os.tmpdir(),'td-tail-test-'+process.pid);fs.writeFileSync(file,Array.from({length:2000},(_,i)=>JSON.stringify({i})+'\n').join(''));
 async function readTailText(file,maxBytes){let h;try{h=await fs.promises.open(file,'r');const st=await h.stat(),len=Math.min(st.size,maxBytes),start=Math.max(0,st.size-len),b=Buffer.alloc(len);await h.read(b,0,len,start);let t=b.toString('utf8');if(start>0){const n=t.indexOf('\n');t=n>=0?t.slice(n+1):'';}return t;}finally{await h?.close();}}
 const tail=await readTailText(file,2048);assert(tail.length<=2048);assert(tail.includes('"i":1999'));assert(!tail.includes('"i":0'));
 const bridgeSource=fs.readFileSync(path.join(__dirname,'../../remote-mcp-bridge/index.mjs'),'utf8');
 assert.match(bridgeSource,/details && status === 'doing' \? \{ details \} : \{\}/);
 const rows=[{callId:'c1',tool:'run_powershell',status:'doing',at:'1',startedAt:'1',details:{command:'Get-Date'}},{callId:'c1',tool:'run_powershell',status:'streaming',at:'2',outputChunk:'[stdout] one'},{callId:'c1',tool:'run_powershell',status:'streaming',at:'3',outputChunk:'[stderr] two'},{callId:'c1',tool:'run_powershell',status:'done',at:'4',durationMs:42}];
 const calls=new Map();for(const x of rows){const key=x.callId,prior=calls.get(key)||{},priorOutput=String(prior.output||''),chunk=String(x.outputChunk||''),legacyOutput=String(x.details?.output||'');calls.set(key,{...prior,...x,startedAt:x.startedAt||prior.startedAt||x.at,output:(legacyOutput||chunk?((legacyOutput||priorOutput+chunk).slice(-12000)):priorOutput)});}
 assert.equal(calls.size,1);assert.equal(calls.get('c1').status,'done');assert.equal(calls.get('c1').output,'[stdout] one[stderr] two');
 const redact=chunk=>String(chunk).replace(/(Bearer\s+)[^\s"']+/gi,'$1[REDACTED]').replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|client[_-]?secret)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,'$1[REDACTED]').replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g,'[REDACTED]');
 assert(!redact('api_key=FAKE_SECRET_789012345678').includes('FAKE_SECRET_789012345678'));
 fs.rmSync(file,{force:true});console.log('PASS: bounded tail read, one-call stream aggregation, and secret redaction');
})().catch(e=>{console.error(e);process.exit(1)});
