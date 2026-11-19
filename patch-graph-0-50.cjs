const fs=require('fs'),p='index.html';
let h=fs.readFileSync(p,'utf8');
if(!h.includes('scaleMax=100'))throw new Error('Expected current graph scale not found');
h=h.replace('scaleMax=100,pad=42','scaleMax=50,pad=42');
h=h.replace('const y=top+i*(base-top)/10,label=100-i*10;','const y=top+i*(base-top)/10,label=50-i*5;');
h=h.replace('const h=(v/scaleMax)*(base-top);','const h=(Math.min(50,Math.max(0,v))/scaleMax)*(base-top);');
fs.writeFileSync(p,h,'utf8');
console.log('GRAPH_SCALE_0_50_PATCHED');