const fs=require('fs');let h=fs.readFileSync('index.html','utf8');
const old='max=Math.max(1,...values),scaleMax=max<=5?Math.max(1,Math.ceil(max)):Math.ceil(max/10)*10,pad=42,right=12,base=height-20,top=12,step=(width-pad-right)/Math.max(1,values.length-1),points=values.map((v,i)=>({x:pad+i*step,y:base-(v/scaleMax)*(base-top)}));';
const neu='max=Math.max(1,...values),scaleMax=max<=10?Math.max(1,Math.ceil(max)):Math.ceil(max/10)*10,pad=42,right=12,base=height-20,top=12,step=(width-pad-right)/Math.max(1,values.length-1),points=values.map((v,i)=>({x:pad+i*step,y:base-(v/scaleMax)*(base-top)}));';
if(!h.includes(old))throw new Error('scale anchor missing');h=h.replace(old,neu);
const oldGrid='for(let i=0;i<10;i++){const y=top+i*(base-top)/9,label=Math.round(scaleMax*(9-i)/9);ctx.beginPath();ctx.moveTo(pad,y);ctx.lineTo(width-right,y);ctx.stroke();ctx.fillText(String(label),pad-8,y);}';
const newGrid='const gridSteps=Math.min(10,scaleMax);for(let i=0;i<=gridSteps;i++){const y=top+i*(base-top)/gridSteps,label=scaleMax-i*(scaleMax/gridSteps);ctx.beginPath();ctx.moveTo(pad,y);ctx.lineTo(width-right,y);ctx.stroke();ctx.fillText(String(Math.round(label)),pad-8,y);}';
if(!h.includes(oldGrid))throw new Error('grid anchor missing');h=h.replace(oldGrid,newGrid);fs.writeFileSync('index.html',h,'utf8');
