import fs from 'node:fs/promises';
const root='C:/Project/tunnel-dashboard';
const sp=root+'/server.mjs',bp=root+'/remote-mcp-bridge/index.mjs',hp=root+'/index.html';
let s=(await fs.readFile(sp,'utf8')).replace(/\r\n/g,'\n');
let b=(await fs.readFile(bp,'utf8')).replace(/\r\n/g,'\n');
let h=(await fs.readFile(hp,'utf8')).replace(/\r\n/g,'\n');
function need(ok,label){if(!ok)throw new Error('missing '+label)}
function rep(obj,oldText,newText,label){need(obj.includes(oldText),label);return obj.replace(oldText,newText)}
// Prevent duplicate stop sequence. Restart endpoint owns the one stop operation.
s=rep(s,"    await stopTunnel();\n    await logEvent('info','Applying embedded Remote MCP Bridge profile');","    await logEvent('info','Applying embedded Remote MCP Bridge profile');",'nested stop in startTunnel');
s=rep(s,"const USAGE_FILE=path.join(STORE,'usage.jsonl');","const USAGE_FILE=path.join(STORE,'usage.jsonl');\nconst SESSION_USAGE_FILE=path.join(STORE,'session-usage.json');",'session usage path');
s=rep(s,"  const tokensToday=inputTokensToday+outputTokensToday;","  const tokensToday=inputTokensToday+outputTokensToday;\n  let sessionUsage={inputTokens:0,outputTokens:0,totalTokens:0,startedAt:null};\n  try{sessionUsage=JSON.parse(await fs.readFile(SESSION_USAGE_FILE,'utf8'))}catch{}",'session usage read');
const oldBuckets="  const buckets=Array.from({length:60},(_,i)=>({minute:new Date(windowStart+(i+1)*60_000).toISOString(),count:0}));\n  for(const item of lastHour){const index=Math.min(59,Math.max(0,Math.floor((Date.parse(item.at)-windowStart)/60_000)));buckets[index].count++;}";
const newBuckets=oldBuckets+"\n  const minuteBuckets=Array.from({length:60},(_,i)=>({second:new Date(minute+(i+1)*1000).toISOString(),count:0}));\n  for(const item of lastMinute){const index=Math.min(59,Math.max(0,Math.floor((Date.parse(item.at)-minute)/1000)));minuteBuckets[index].count++;}";
s=rep(s,oldBuckets,newBuckets,'chart buckets');
s=rep(s,"contextUsed:tokensToday,contextLimit:272000,contextBasis:'estimated_bridge_tokens_today'","contextUsed:Number(sessionUsage.totalTokens)||0,contextLimit:272000,contextBasis:'current_mcp_session_estimate',sessionStartedAt:sessionUsage.startedAt||null",'ctx source');
s=rep(s,"    buckets,\n    recent:","    buckets,\n    minuteBuckets,\n    recent:",'minute buckets response');
const usageRoute="    if(req.method==='GET'&&req.url==='/api/usage')return send(res,200,await usageSummary());";
s=rep(s,usageRoute,usageRoute+"\n    if(req.method==='POST'&&req.url==='/api/context/reset'){const reset={startedAt:new Date().toISOString(),inputTokens:0,outputTokens:0,totalTokens:0};await fs.mkdir(STORE,{recursive:true});await fs.writeFile(SESSION_USAGE_FILE,JSON.stringify(reset),'utf8');pushUpdate('usage');return send(res,200,{ok:true,...reset});}",'reset route');
s=s.replace("if(name==='usage.jsonl')pushUpdate('usage');else if(name==='activity.jsonl'||name==='tunnel-client.log')pushUpdate('logs')","if(name==='usage.jsonl'||name==='session-usage.json')pushUpdate('usage');else if(name==='activity.jsonl'||name==='tunnel-client.log')pushUpdate('logs')");
// Bridge per-process session estimates start at zero, incremented from tool input/output size only.
b=rep(b,"const ACTIVITY_FILE = path.join(process.env.APPDATA || path.join(PROFILE, 'AppData', 'Roaming'), 'TunnelDashboard', 'activity.jsonl');","const ACTIVITY_FILE = path.join(process.env.APPDATA || path.join(PROFILE, 'AppData', 'Roaming'), 'TunnelDashboard', 'activity.jsonl');\nconst SESSION_USAGE_FILE = path.join(process.env.APPDATA || path.join(PROFILE, 'AppData', 'Roaming'), 'TunnelDashboard', 'session-usage.json');\nconst SESSION_STARTED_AT = new Date().toISOString();\nawait fs.mkdir(path.dirname(SESSION_USAGE_FILE), { recursive: true });\nawait fs.writeFile(SESSION_USAGE_FILE, JSON.stringify({ startedAt: SESSION_STARTED_AT, inputTokens: 0, outputTokens: 0, totalTokens: 0 }), 'utf8');",'bridge session init');
const fin="  } finally {\n    await recordActivity(outcome === 'error' ? 'error' : 'done', Date.now() - started);";
const finNew="  } finally {\n    try { const session = JSON.parse(await fs.readFile(SESSION_USAGE_FILE, 'utf8')); session.inputTokens=(Number(session.inputTokens)||0)+Math.ceil(inputChars/4); session.outputTokens=(Number(session.outputTokens)||0)+Math.ceil(outputChars/4); session.totalTokens=session.inputTokens+session.outputTokens; await fs.writeFile(SESSION_USAGE_FILE,JSON.stringify(session),'utf8'); } catch { }\n    await recordActivity(outcome === 'error' ? 'error' : 'done', Date.now() - started);";
b=rep(b,fin,finNew,'bridge session increment');
// CSS and nav
h=rep(h,".shell{width:100%;max-width:none;margin:0;padding:18px 22px 30px}",".shell{width:100%;max-width:none;margin:0;padding:18px 22px 30px}\n.nav-chips{display:flex;gap:9px;flex-wrap:wrap;margin:-8px 0 18px;position:sticky;top:0;z-index:10;padding:8px 0;background:#f3f6fb}\n.nav-chip{border:1px solid #dbe5f1;border-radius:999px;background:#fff;color:#52647c;padding:9px 16px;font-size:13px;font-weight:700}\n.nav-chip.active{background:#173b73;color:#fff;border-color:#173b73;box-shadow:0 5px 14px #173b7322}\n.page-panel{display:none;min-width:0}.page-panel.active{display:grid;gap:16px}",'nav css');
h=rep(h,"</header>\n<main>","</header>\n<nav class=\"nav-chips\" aria-label=\"Dashboard sections\"><button class=\"nav-chip active\" data-page=\"overview\">Overview</button><button class=\"nav-chip\" data-page=\"usage\">Usage Monitor</button><button class=\"nav-chip\" data-page=\"logs\">Live Log</button><button class=\"nav-chip\" data-page=\"settings\">Settings</button></nav>\n<main>",'nav chips');
h=rep(h,' <section class="card overview" aria-labelledby="stateTitle">',' <section class="page-panel active" id="page-overview">\n <section class="card overview" aria-labelledby="stateTitle">','overview wrapper');
h=rep(h,' <section class="card" aria-labelledby="usageTitle">',' </section>\n <section class="page-panel" id="page-usage">\n <section class="card" aria-labelledby="usageTitle">','usage wrapper');
h=rep(h,' <section class="card" aria-labelledby="logsTitle">',' </section>\n </section>\n <section class="page-panel" id="page-logs">\n <section class="card" aria-labelledby="logsTitle">','logs wrapper');
h=rep(h,' <div class="settings-grid">',' </section>\n </section>\n <section class="page-panel" id="page-settings">\n <div class="settings-grid">','settings wrapper');
h=rep(h,'</iframe></details>\n</main>','</iframe></details>\n </section>\n</main>','close settings wrapper');
need(/<div class="usage-stat"><div class="usage-label">[^<]*<\/div><div class="chart-tools"><select id="usageWindow"[\s\S]*?id="usageWindowCount"[\s\S]*?<\/div><\/div>/.test(h),'old usage window KPI');
h=h.replace(/<div class="usage-stat"><div class="usage-label">[^<]*<\/div><div class="chart-tools"><select id="usageWindow"[\s\S]*?id="usageWindowCount"[\s\S]*?<\/div><\/div>/,'<div class="usage-stat"><div class="usage-label">Calls · Last 1 hour</div><div class="usage-number" id="usageLastHour">0</div></div>');
need(/<div class="chart-tools"><select id="chartType"/.test(h),'chart controls');
h=h.replace('<div class="chart-tools"><select id="chartType"','<div class="chart-tools"><select id="chartWindow" aria-label="Chart time window"><option value="hour" selected>1h</option><option value="minute">1m</option></select><select id="chartType"');
h=rep(h,'<strong style="font-size:13px;color:#40536d">','<strong style="font-size:13px;color:#40536d" id="chartHeading">','chart heading');
// Replace context note body by stable ids, no localized-string matching.
const ctxStart=h.indexOf('<div class="ctx-head">');
const ctxEnd=h.indexOf('</div></div>',ctxStart);
need(ctxStart>=0&&ctxEnd>ctxStart,'ctx block');
h=h.slice(0,ctxStart)+'<div class="ctx-head"><strong>Current MCP Session Budget</strong><div style="display:flex;align-items:center;gap:10px"><strong id="ctxValue">0 / 272,000 tokens · 0%</strong><button class="btn-secondary" id="resetContext" type="button">Reset chat</button></div></div><div class="ctx-progress"><span id="ctxBar"></span></div><div class="help" id="ctxFoot">Estimated MCP tool input/output only. New Bridge session starts at zero.</div>'+h.slice(ctxEnd+12);
// JS
h=rep(h,"  const windowMode=$('#usageWindow').value;\n  $('#usageWindowCount').textContent=windowMode==='minute'?(d.lastMinute??0):(d.lastHour??0);","  $('#usageLastHour').textContent=d.lastHour??0;",'KPI JS');
h=rep(h,"  const used=Number(d.contextUsed??d.tokensToday??0),limit=272000,pct=Math.min(100,used/limit*100);","  const used=Number(d.contextUsed??0),limit=272000,pct=Math.min(100,used/limit*100);",'ctx JS');
const footLine=/  \$\('#ctxFoot'\)\.textContent=.*;\n  drawUsageChart\(d\.buckets\|\|\[\]\);/;
need(footLine.test(h),'usage chart render call');
h=h.replace(footLine,"  $('#ctxFoot').textContent='Estimated MCP tool input/output in this session; not the full ChatGPT context.';\n  lastUsageBucketsHour=d.buckets||[];lastUsageBucketsMinute=d.minuteBuckets||[];renderUsageChart();");
h=rep(h,"let lastUsageBuckets=[];\nfunction drawUsageChart(buckets){\n lastUsageBuckets=buckets;","let lastUsageBucketsHour=[],lastUsageBucketsMinute=[];\nfunction renderUsageChart(){const mode=$('#chartWindow').value;const buckets=mode==='minute'?lastUsageBucketsMinute:lastUsageBucketsHour;$('#chartHeading').textContent='Tool calls · '+(mode==='minute'?'last 1 minute':'last 1 hour');drawUsageChart(buckets);}\nfunction drawUsageChart(buckets){",'chart switcher');
h=rep(h,"$('#chartType').onchange=()=>drawUsageChart(lastUsageBuckets);","$('#chartType').onchange=renderUsageChart;$('#chartWindow').onchange=renderUsageChart;",'chart change handler');
h=rep(h,"$('#logCategory').onchange=renderLogs;$('#logStatus').onchange=renderLogs;$('#usageWindow').onchange=loadUsage;","$('#logCategory').onchange=renderLogs;$('#logStatus').onchange=renderLogs;",'remove old usage selector handler');
const navHandlers="document.querySelectorAll('.nav-chip').forEach(button=>button.addEventListener('click',()=>{const page=button.dataset.page;document.querySelectorAll('.nav-chip').forEach(x=>x.classList.toggle('active',x===button));document.querySelectorAll('.page-panel').forEach(x=>x.classList.toggle('active',x.id==='page-'+page));if(page==='usage')loadUsage();if(page==='logs')loadLogs();}));\n$('#resetContext').onclick=async()=>{const button=$('#resetContext');button.disabled=true;try{await api('/api/context/reset',{});await loadUsage();notice('MCP session estimate reset to 0 / 272K.');}catch(e){notice(e.message,false);}finally{button.disabled=false;}};\n";
h=rep(h,"load();loadUsage();loadLogs();setInterval(load,5000);setInterval(loadUsage,5000);",navHandlers+"load();loadUsage();loadLogs();setInterval(load,5000);setInterval(loadUsage,5000);",'nav handlers');
for(const file of [sp,bp,hp])await fs.copyFile(file,file+'.bak-20261119-clarify');
for(const [file,data] of [[sp,s],[bp,b],[hp,h]])await fs.writeFile(file,data.replace(/\n/g,'\r\n'),'utf8');
console.log('PATCH_APPLIED');
