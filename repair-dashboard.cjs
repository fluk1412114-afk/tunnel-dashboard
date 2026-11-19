const fs=require('fs'); const p='index.html'; let s=fs.readFileSync(p,'utf8');
function need(v,m){if(!v)throw Error(m)}
const nav='<nav class="nav-chips" aria-label="Dashboard sections"><button class="nav-chip active" data-page="overview">Overview</button><button class="nav-chip" data-page="usage">Usage Monitor</button><button class="nav-chip" data-page="logs">Live Log</button></nav>\n';
need(s.includes('<main>'),'main missing'); s=s.replace('<main>',nav+'<main>');
const a=s.indexOf('class="card overview"');
const b0=s.indexOf('aria-labelledby="usageTitle"');
const b=s.lastIndexOf('<section',b0);
const c0=s.indexOf('aria-labelledby="logsTitle"');
const c=s.lastIndexOf('<section',c0);
const d=s.indexOf('<div class="settings-grid">',c);
const e=s.indexOf('<details><summary>',d);
const z=s.indexOf('</main>',e);
need([a,b,c,d,e,z].every(x=>x>=0),'page markers missing '+[a,b,c,d,e,z]);
const overview=s.slice(a-10,b);
const usage=s.slice(b,c);
const logs=s.slice(c,d);
const settings=s.slice(d,e);
const details=s.slice(e,z);
const panels='<section class="page-panel active" id="page-overview">\n'+overview+settings+details+'</section>\n'+
'<section class="page-panel" id="page-usage">\n'+usage+'</section>\n'+
'<section class="page-panel" id="page-logs">\n'+logs+'</section>\n';
s=s.slice(0,a-10)+panels+s.slice(z);
s=s.replace('id="usageWindow"','id="chartWindow"').replace('id="usageWindowCount"','id="usageLastHour"');
s=s.replace('<option value="area">','<option value="area" selected>');
s=s.replace("const windowMode=$('#chartWindow').value;\n   $('#usageLastHour').textContent=windowMode==='minute'?(d.lastMinute??0):(d.lastHour??0);","$('#usageLastHour').textContent=d.lastHour??0;");
s=s.replace("drawUsageChart(d.buckets||[]);","lastUsageBucketsHour=d.buckets||[];lastUsageBucketsMinute=d.minuteBuckets||[];drawUsageChart($('#chartWindow').value==='minute'?lastUsageBucketsMinute:lastUsageBucketsHour);");
s=s.replace("let lastUsageBuckets=[];","let lastUsageBuckets=[],lastUsageBucketsHour=[],lastUsageBucketsMinute=[];");
s=s.replace("$('#chartType').onchange=()=>drawUsageChart(lastUsageBuckets);","$('#chartType').onchange=()=>drawUsageChart(lastUsageBuckets);$('#chartWindow').onchange=()=>drawUsageChart($('#chartWindow').value==='minute'?lastUsageBucketsMinute:lastUsageBucketsHour);");
s=s.replace("$('#logCategory').onchange=renderLogs;$('#logStatus').onchange=renderLogs;$('#chartWindow').onchange=loadUsage;","$('#logCategory').onchange=renderLogs;$('#logStatus').onchange=renderLogs;");
s=s.replace('<strong id="ctxValue">0 / 272,000 tokens</strong>','<div style="display:flex;align-items:center;gap:10px"><strong id="ctxValue">0 / 272,000 tokens</strong><button class="btn-secondary" id="resetContext" type="button">Reset chat</button></div>');
s=s.replace("$('#ctxFoot').textContent='Estimated MCP tool input/output only. New Bridge session starts at zero.';","$('#ctxFoot').textContent='Estimated MCP tool input/output only; not the full ChatGPT context.';");
const handler="document.querySelectorAll('.nav-chip').forEach(button=>button.addEventListener('click',()=>{const page=button.dataset.page;document.querySelectorAll('.nav-chip').forEach(x=>x.classList.toggle('active',x===button));document.querySelectorAll('.page-panel').forEach(x=>x.classList.toggle('active',x.id==='page-'+page));if(page==='usage')loadUsage();if(page==='logs')loadLogs();}));\n";
const reset="$('#resetContext').onclick=async()=>{const button=$('#resetContext');button.disabled=true;try{await api('/api/context/reset',{});await loadUsage();notice('MCP session estimate reset to 0 / 272K.');}catch(e){notice(e.message,false);}finally{button.disabled=false;}};\n";
need(s.includes('load();loadUsage();loadLogs();'),'init missing');
s=s.replace('load();loadUsage();loadLogs();',handler+reset+'load();loadUsage();loadLogs();');
fs.writeFileSync(p,s,'utf8');
console.log('thai='+((s.match(/[ก-๙]/g)||[]).length),'chips='+((s.match(/class="nav-chip/g)||[]).length),'panels='+((s.match(/class="page-panel/g)||[]).length),'chartWindow='+s.includes('id="chartWindow"'),'area='+s.includes('value="area" selected'),'ctxReset='+s.includes("$('#resetContext').onclick"));
