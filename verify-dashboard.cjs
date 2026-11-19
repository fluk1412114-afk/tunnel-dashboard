const fs=require('fs'),vm=require('vm'),h=fs.readFileSync('index.html','utf8');
for(const x of h.matchAll(/<script>([\s\S]*?)<\/script>/g))new vm.Script(x[1]);
for(const s of ['scaleMax=50','label=50-i*5','Math.min(50,Math.max(0,v))','74,000'])if(!h.includes(s))throw Error('Missing '+s);
console.log('INLINE_JS_OK GRAPH_0_50_OK CTX_74K_OK');