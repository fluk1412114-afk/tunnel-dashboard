const fs=require('fs');const p='index.html';let s=fs.readFileSync(p,'utf8');
const ctx='<strong id="ctxValue">0 / 272,000 tokens · 0%</strong>';
if(!s.includes(ctx))throw Error('ctx value not found');
s=s.replace(ctx,'<div style="display:flex;align-items:center;gap:10px"><strong id="ctxValue">0 / 272,000 tokens · 0%</strong><button class="btn-secondary" id="resetContext" type="button">Reset chat</button></div>');
s=s.replace("$('#logCategory').onchange=renderLogs;$('#logStatus').onchange=renderLogs;$('#usageWindow').onchange=loadUsage;","$('#logCategory').onchange=renderLogs;$('#logStatus').onchange=renderLogs;");
const old="$('#chartType').onchange=()=>drawUsageChart(lastUsageBuckets);";
if(s.includes(old)&&!s.includes("$('#chartWindow').onchange="))s=s.replace(old,old+"$('#chartWindow').onchange=()=>{const minute=$('#chartWindow').value==='minute';$('#chartHeading').textContent=minute?'จำนวนการเรียกใช้ · 1 นาทีล่าสุด':'จำนวนการเรียกใช้ · 1 ชั่วโมงล่าสุด';drawUsageChart(minute?lastUsageBucketsMinute:lastUsageBucketsHour);};");
fs.writeFileSync(p,s,'utf8');console.log('ctx button inserted; stale selector removed');
