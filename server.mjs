import http from 'node:http';
import fs from 'node:fs/promises';
import {watch} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawn,execFileSync} from 'node:child_process';

const ROOT=path.dirname(fileURLToPath(import.meta.url));
const HOST='127.0.0.1',PORT=3211,TUNNEL_PORT=25836;
const PROFILE=path.join(process.env.APPDATA||'','tunnel-client','remote-mcp.yaml');
const EXE=path.join(process.env.APPDATA||'','MCPAIPluginTunnelManagerFlutter','bin','tunnel-client.exe');
const BUNDLED_TUNNEL=path.join(ROOT,'remote-mcp-bridge','vendor','tunnel-client','tunnel-client.exe');
const STORE=path.join(process.env.APPDATA||'','TunnelDashboard');
const LOCAL_STORE=path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'TunnelDashboard');
const CREDENTIAL=path.join(LOCAL_STORE,'api-key.dpapi');
const LEGACY_CREDENTIAL=path.join(STORE,'api-key.dpapi');
const PIDFILE=path.join(STORE,'tunnel-client.pid');
const RECONNECT_FILE=path.join(STORE,'auto-reconnect.json');
const LOGFILE=path.join(STORE,'tunnel-client.log');
const USAGE_FILE=path.join(STORE,'usage.jsonl');
const SESSION_USAGE_FILE=path.join(STORE,'session-usage.json');
const ACTIVITY_FILE=path.join(STORE,'activity.jsonl');
const EVENT_FILE=path.join(STORE,'dashboard-events.jsonl');
const BRIDGE_ENTRY=path.join(ROOT,'remote-mcp-bridge','index.mjs');
const BRIDGE_LAUNCHER=path.join(ROOT,'remote-mcp-bridge','BridgeLauncher.exe');
const BRIDGE_COMMAND=BRIDGE_LAUNCHER.replace(/\\/g,'/');

let busy=false;
let actionBusy=false;
let credentialMaskCache='',credentialMaskLoaded=false;
let autoReconnectEnabled=false,reconnectTimer=null,reconnectAttempt=0,reconnecting=false,lastTunnelError='';
let healthCheckInFlight=false;
const reconnectDelays=[5000,10000,20000,40000,60000];
async function saveReconnectPreference(){await fs.mkdir(STORE,{recursive:true});await fs.writeFile(RECONNECT_FILE,JSON.stringify({enabled:autoReconnectEnabled,updatedAt:new Date().toISOString()}),'utf8');}
async function loadReconnectPreference(){try{const saved=JSON.parse(await fs.readFile(RECONNECT_FILE,'utf8'));autoReconnectEnabled=saved.enabled===true;}catch{autoReconnectEnabled=false;}}
function cancelReconnect(){if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null;}reconnecting=false;reconnectAttempt=0;}
function scheduleReconnect(reason='Tunnel connection lost'){
  if(!autoReconnectEnabled||reconnectTimer||reconnecting||actionBusy||busy)return;
  if(reconnectAttempt>=12){lastTunnelError='Auto Reconnect stopped after 12 unsuccessful attempts';logEvent('error',lastTunnelError);return;}
  const baseDelay=reconnectDelays[Math.min(reconnectAttempt,reconnectDelays.length-1)];
  const delay=Math.round(baseDelay*(0.8+Math.random()*0.4));
  reconnectAttempt++;
  logEvent('warning',reason+' · retry '+reconnectAttempt+'/12 in '+Math.round(delay/1000)+'s');
  reconnectTimer=setTimeout(async()=>{
    reconnectTimer=null;
    if(!autoReconnectEnabled||actionBusy)return;
    reconnecting=true;
    try{
      if(await probe(TUNNEL_PORT)){reconnectAttempt=0;lastTunnelError='';await logEvent('success','Tunnel connection recovered');return;}
      if(!autoReconnectEnabled||actionBusy)return;
      await logEvent('info','Auto Reconnect attempt '+reconnectAttempt+'/12');
      await startTunnel({automatic:true});
      reconnectAttempt=0;lastTunnelError='';
    }catch(error){lastTunnelError=String(error?.message||error);await logEvent('error','Auto Reconnect failed: '+lastTunnelError.slice(0,180));}
    finally{reconnecting=false;if(autoReconnectEnabled&&!(await probe(TUNNEL_PORT)))scheduleReconnect('Tunnel is still disconnected');}
  },delay);
}
setInterval(async()=>{
  if(!autoReconnectEnabled||actionBusy||busy||reconnecting||healthCheckInFlight)return;
  healthCheckInFlight=true;
  try{
    if(await probe(TUNNEL_PORT)){if(reconnectAttempt||reconnectTimer){cancelReconnect();lastTunnelError='';logEvent('success','Tunnel connection is healthy');}return;}
    scheduleReconnect('Tunnel health check failed');
  }finally{healthCheckInFlight=false;}
},10000).unref?.();
const sseClients=new Set();
let currentActivity={state:'waiting',message:'Dashboard started; waiting for activity',at:new Date().toISOString()};
function pushUpdate(kind='logs'){const nl=String.fromCharCode(10),payload='event: update'+nl+'data: '+JSON.stringify({kind,at:new Date().toISOString()})+nl+nl;for(const client of sseClients){try{client.write(payload)}catch{sseClients.delete(client)}}}

function send(res,code,body,type='application/json; charset=utf-8'){
  res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
  res.end(type.startsWith('application/json')?JSON.stringify(body):body);
}
function allowed(req){
  const h=req.headers.host||'',o=req.headers.origin;
  return ['127.0.0.1:3211','localhost:3211'].includes(h)&&(!o||['http://127.0.0.1:3211','http://localhost:3211'].includes(o));
}
async function readBody(req){
  let raw='';
  for await(const c of req){raw+=c;if(raw.length>8192)throw Error('Request too large')}
  return JSON.parse(raw||'{}');
}
async function getTunnelId(){
  let t='';
  try{t=await fs.readFile(PROFILE,'utf8')}catch(error){if(error?.code==='ENOENT')return '';throw error;}
  const nl=String.fromCharCode(10),line=t.split(nl).map(x=>x.replaceAll(String.fromCharCode(13),'')).find(x=>x.trimStart().startsWith('tunnel_id:'));
  return line?line.slice(line.indexOf(':')+1).trim().replaceAll('"','').replaceAll("'",''):'';
}
async function probe(port,route='/readyz'){
  try{
    const r=await fetch('http://127.0.0.1:'+port+route,{signal:AbortSignal.timeout(1200)});
    if(!r.ok)return false;
    const body=await r.text();
    return route!='/readyz'||body.trim()==='ready';
  }catch{return false}
}
let serenaProbeAt=0,serenaProbeResult=null,serenaProbeInFlight=null;
async function probeSerena(){
  if(serenaProbeInFlight)return serenaProbeInFlight;
  if(serenaProbeAt&&Date.now()-serenaProbeAt<30000)return serenaProbeResult;
  serenaProbeInFlight=(async()=>{
    try{
      const r=await fetch('http://127.0.0.1:38082/mcp',{
        method:'POST',
        headers:{'Content-Type':'application/json','Accept':'application/json, text/event-stream','MCP-Protocol-Version':'2025-03-26'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'tunnel-dashboard-healthcheck',version:'1.0'}}}),
        signal:AbortSignal.timeout(2500)
      });
      if(!r.ok)return false;
      const body=await r.text();
      return body.includes('"result"')&&body.includes('"protocolVersion"');
    }catch{return false}finally{serenaProbeAt=Date.now();}
  })();
  try{serenaProbeResult=await serenaProbeInFlight;return serenaProbeResult;}finally{serenaProbeInFlight=null;}
}
function classifyTunnelFailure(message,logText=''){
  const evidence=(String(message||'')+'\n'+String(logText||'')).slice(-50000);
  const match=evidence.match(/(?:http(?:_status|\s+status)?|status(?:_code)?|response\s+code)[^0-9]{0,16}(401|403|429|5\d{2})\b/i);
  const code=match?Number(match[1]):/invalid api key|unauthori[sz]ed/i.test(evidence)?401:/forbidden|permission denied/i.test(evidence)?403:/rate.?limit|too many requests/i.test(evidence)?429:null;
  if(code===401)return 'OpenAI rejected the API Key (HTTP 401). Check the saved key and its validity.';
  if(code===403)return 'OpenAI denied access (HTTP 403). Check account, project, or Tunnel permissions.';
  if(code===429)return 'OpenAI rate-limited the Tunnel request (HTTP 429). Automatic retries paused to avoid repeated rejection.';
  if(code>=500&&code<=599)return 'OpenAI control plane returned HTTP '+code+'. Automatic retry will use backoff.';
  if(/timeout|timed out|deadline exceeded/i.test(evidence))return 'Tunnel Client timed out contacting the OpenAI control plane. Check network connectivity; automatic retry will use backoff.';
  return String(message||'Tunnel start failed');
}
function ps(script,input){
  return execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{
    input,encoding:'utf8',windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,TUNNEL_DASHBOARD_EXE:EXE}
  }).trim();
}
async function getPid(){
  try{return Number((await fs.readFile(PIDFILE,'utf8')).trim())}catch{return 0}
}
async function encryptKey(key){
  await fs.mkdir(LOCAL_STORE,{recursive:true});
  const script="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$v=[Console]::In.ReadToEnd();$bytes=[Text.Encoding]::UTF8.GetBytes($v);$protected=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine);[Console]::Out.Write('TDAPI2:'+[Convert]::ToBase64String($protected))";
  const enc=ps(script,key);
  if(!enc.startsWith('TDAPI2:')||enc.length<20)throw Error('Could not encrypt API Key with machine-bound Windows DPAPI');
  const tmp=CREDENTIAL+'.tmp-'+process.pid;
  await fs.writeFile(tmp,enc,{encoding:'utf8',mode:0o600});
  await fs.rename(tmp,CREDENTIAL);
  await fs.rm(LEGACY_CREDENTIAL,{force:true}).catch(()=>{});
}
async function decryptKey(){
  const script="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$v=[IO.File]::ReadAllText($env:TUNNEL_DASHBOARD_CREDENTIAL).Trim();if($v.StartsWith('TDAPI2:')){$blob=[Convert]::FromBase64String($v.Substring(7));$plain=[Security.Cryptography.ProtectedData]::Unprotect($blob,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine);[Console]::Out.Write([Text.Encoding]::UTF8.GetString($plain))}elseif($v.StartsWith('TDAPI1:')){$blob=[Convert]::FromBase64String($v.Substring(7));$plain=[Security.Cryptography.ProtectedData]::Unprotect($blob,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::Out.Write([Text.Encoding]::UTF8.GetString($plain))}else{$s=ConvertTo-SecureString -String $v;$p=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s);try{[Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p))}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p)}}";
  const readCredential=async(file)=>execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,env:{...process.env,TUNNEL_DASHBOARD_CREDENTIAL:file},stdio:['ignore','pipe','pipe']}).trim();
  try{
    await fs.access(CREDENTIAL);
    return await readCredential(CREDENTIAL);
  }catch(currentError){
    try{
      await fs.access(LEGACY_CREDENTIAL);
      const legacyKey=await readCredential(LEGACY_CREDENTIAL);
      if(!legacyKey)throw Error('Legacy credential is empty');
      await encryptKey(legacyKey);
      return legacyKey;
    }catch(legacyError){
      throw Error('No usable API Key is saved for this Windows device. Enter and save this device’s API Key in Dashboard Settings. Credential files from another device cannot be decrypted.');
    }
  }
}
async function maskedCredential(){
  if(credentialMaskLoaded)return credentialMaskCache;
  credentialMaskLoaded=true;
  try{const key=await decryptKey();credentialMaskCache=key.length>8?key.slice(0,3)+'...'+key.slice(-4):'••••';}catch{credentialMaskCache='';}
  return credentialMaskCache;
}
async function stopTunnel(){
  await logEvent('info','Stopping Tunnel Client process');
  const pid=await getPid();
  if(pid){
    const check="$p=Get-Process -Id "+pid+" -ErrorAction SilentlyContinue; if($p -and $p.Path -ieq $env:TUNNEL_DASHBOARD_EXE){'MATCH'}else{'NO_MATCH'}";
    let matches=false;
    try{
      matches=ps(check).trim()==='MATCH';
    }catch{}
    if(matches){
      await logEvent('info','Stopping managed Tunnel Client PID '+pid+' (hidden process mode)');
      try{execFileSync('taskkill.exe',['/PID',String(pid),'/T','/F'],{stdio:'ignore',windowsHide:true})}catch{}
    }
    await fs.rm(PIDFILE,{force:true});
  }
  for(let i=0;i<20;i++){
    if(!(await probe(TUNNEL_PORT))){await logEvent('success','Tunnel Client stopped');return true;}
    await new Promise(r=>setTimeout(r,300));
  }
  return !(await probe(TUNNEL_PORT));
}
async function ensureTunnelClientInstalled(){
  await fs.mkdir(path.dirname(EXE),{recursive:true});
  try{await fs.access(EXE);return{existing:true};}catch{}
  await fs.access(BUNDLED_TUNNEL).catch(()=>{throw Error('Bundled Tunnel Client executable is missing from this download');});
  await fs.copyFile(BUNDLED_TUNNEL,EXE);
  return{installed:true};
}

async function startTunnel({automatic=false}={}){
  if(busy)throw Error('Tunnel start is already in progress; duplicate process launch blocked');
  busy=true;
  let key='',logOffset=0;
  try{
    await ensureTunnelClientInstalled();
    await logEvent('info',automatic?'Auto Reconnect · checking local Tunnel Client port':'Start requested · checking local Tunnel Client port');
    if(await probe(TUNNEL_PORT)){lastTunnelError='';reconnectAttempt=0;await logEvent('info','Tunnel Client already listening; no new process created');return{ok:true,alreadyRunning:true};}
    const existingPid=await getPid();
    if(existingPid){
      const check="$p=Get-Process -Id "+existingPid+" -ErrorAction SilentlyContinue; if($p -and $p.Path -ieq $env:TUNNEL_DASHBOARD_EXE){'MATCH'}else{'NO_MATCH'}";
      let managed=false;try{managed=ps(check).trim()==='MATCH'}catch{}
      if(managed)throw Error('Managed Tunnel Client PID '+existingPid+' is still running but not ready; duplicate launch blocked');
      await fs.rm(PIDFILE,{force:true});
    }
    await fs.mkdir(STORE,{recursive:true});
    await logEvent('info','Applying embedded Remote MCP Bridge profile');
    await ensureBridgeProfile();
    key=await decryptKey();
    if(!key)throw Error('à¹„à¸¡à¹ˆà¸žà¸š API Key à¸—à¸µà¹ˆà¸šà¸±à¸™à¸—à¸¶à¸à¹„à¸§à¹‰ à¸à¸£à¸¸à¸“à¸²à¸šà¸±à¸™à¸—à¸¶à¸à¸„à¸µà¸¢à¹Œà¹ƒà¸«à¸¡à¹ˆà¹ƒà¸™à¸«à¸™à¹‰à¸² Dashboard');
    logOffset=await fs.stat(LOGFILE).then(stat=>stat.size).catch(()=>0);
    const env={...process.env,CONTROL_PLANE_API_KEY:key};
    const args=['run','--profile-file',PROFILE,'--log.file',LOGFILE,'--log.format','json'];
    const p=spawn(EXE,args,{cwd:path.dirname(PROFILE),env,stdio:'ignore',windowsHide:true});
    await logEvent('info','Tunnel Client spawned with windowsHide and inherited hidden console; PID '+(p.pid||'pending'));
    key='';
    if(!p.pid)throw Error('Windows à¹„à¸¡à¹ˆà¸ªà¸²à¸¡à¸²à¸£à¸–à¸ªà¸£à¹‰à¸²à¸‡ Tunnel Client process à¹„à¸”à¹‰');
    let exitInfo=null,launchError=null;
    p.once('exit',(code,signal)=>{exitInfo={code,signal};if(autoReconnectEnabled){lastTunnelError='Tunnel Client exited (code '+code+', signal '+signal+')';logEvent('error',lastTunnelError);scheduleReconnect('Tunnel Client process exited');}});
    p.once('error',e=>{launchError=e.message});
    await fs.writeFile(PIDFILE,String(p.pid),{encoding:'utf8',mode:0o600});
    p.unref();
    await logEvent('waiting','Waiting for Tunnel Client readiness on port '+TUNNEL_PORT);
    for(let i=0;i<40;i++){
      if(await probe(TUNNEL_PORT)){lastTunnelError='';reconnectAttempt=0;await logEvent('success','Tunnel Client ready on port '+TUNNEL_PORT+' · PID '+p.pid);return{ok:true,pid:p.pid,logFile:LOGFILE};}
      if(launchError)throw Error('Windows spawn error: '+launchError);
      if(exitInfo)throw Error('Tunnel Client process exited early (code '+exitInfo.code+', signal '+exitInfo.signal+'). à¸•à¸£à¸§à¸ˆ Log: '+LOGFILE);
      await new Promise(r=>setTimeout(r,500));
    }
    throw Error('Tunnel Client à¸¢à¸±à¸‡à¹„à¸¡à¹ˆ Ready à¸ à¸²à¸¢à¹ƒà¸™ 20 à¸§à¸´à¸™à¸²à¸—à¸µ à¸•à¸£à¸§à¸ˆ Log: '+LOGFILE);
  }catch(error){
    const rawLog=await fs.readFile(LOGFILE).catch(()=>Buffer.alloc(0));
    const recentLog=rawLog.subarray(Math.min(logOffset,rawLog.length)).toString('utf8');
    lastTunnelError=classifyTunnelFailure(error?.message,recentLog);
    if(/HTTP (401|403|429)/.test(lastTunnelError)){
      autoReconnectEnabled=false;
      await saveReconnectPreference().catch(()=>{});
      await logEvent('warning','Auto Reconnect paused because OpenAI rejected or rate-limited the request');
    }
    await logEvent('error','Tunnel start failed: '+lastTunnelError.slice(0,220));
    throw Error(lastTunnelError);
  }finally{
    key='';
    busy=false;
  }
}
async function logEvent(level,message){
  const state=level==='error'?'error':level==='waiting'||level==='warning'?'waiting':level==='success'?'done':'doing';
  currentActivity={state,message:String(message),at:new Date().toISOString()};
  try{await fs.mkdir(STORE,{recursive:true});await fs.appendFile(EVENT_FILE,JSON.stringify({at:currentActivity.at,level,message,status:state})+String.fromCharCode(10),'utf8');}catch{}
  pushUpdate('logs');
}
async function liveLogs(){
  const items=[];
  const lines=raw=>raw.replaceAll(String.fromCharCode(92)+'n',String.fromCharCode(10)).split(String.fromCharCode(10)).filter(Boolean);
  const stateFor=level=>level==='error'?'error':level==='waiting'||level==='warning'?'waiting':level==='success'?'done':'doing';
  try{const raw=await fs.readFile(EVENT_FILE,'utf8');for(const line of lines(raw).slice(-100)){try{const x=JSON.parse(line);items.push({at:x.at,source:'Dashboard',category:'dashboard',level:x.level,status:x.status||stateFor(x.level),message:x.message});}catch{}}}catch{}
  try{
    const raw=await fs.readFile(ACTIVITY_FILE,'utf8'),calls=new Map();
    for(const line of lines(raw).slice(-240)){try{const x=JSON.parse(line);if(!x.tool)continue;const key=x.callId||('legacy-'+x.tool+'-'+x.at);const prior=calls.get(key)||{};calls.set(key,{...prior,...x,startedAt:x.startedAt||prior.startedAt||x.at});}catch{}}
    for(const x of calls.values()){const status=x.status||'doing',at=x.startedAt||x.at,startLabel=new Date(at).toLocaleTimeString('th-TH');const detail=status==='doing'?'กำลังทำงาน':status==='error'?'ผิดพลาด':'สำเร็จ';const duration=status==='doing'?'กำลังจับเวลา':(Number(x.durationMs)||0)+' ms';items.push({at,source:'MCP',category:'mcp',level:status==='error'?'error':status==='done'?'success':'info',status:status==='done'?'done':status==='error'?'error':'doing',message:'Tool: '+x.tool+' · เริ่ม '+startLabel+' · '+detail+' · '+duration,details:x.details||null});}
  }catch{}
  try{const raw=await fs.readFile(LOGFILE,'utf8');for(const line of lines(raw.slice(-160000))){try{const x=JSON.parse(line);if(x.msg){const message=String(x.msg);if(/dispatcher forwarded command to MCP server|OnStart hook (executing|executed)|starting control-plane poller|waiting for startup catalog before first control-plane poll/i.test(message))continue;const level=String(x.level||'info').toLowerCase();items.push({at:x.time||new Date().toISOString(),source:'Tunnel Client',category:'tunnel',level,status:stateFor(level),message:message.slice(0,240)});}}catch{}}}catch{}
  if(actionBusy)items.push({at:currentActivity.at,source:'Dashboard',category:'dashboard',level:'info',status:currentActivity.state,message:currentActivity.message});
  return items.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,120);
}
async function usageSummary(){
  const now=Date.now(), second=now-1_000, minute=now-60_000, fiveMinute=now-5*60_000, tenMinute=now-10*60_000, hour=now-60*60_000, localDay=value=>{const d=new Date(value);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}, day=localDay(now), windowStart=hour;
  let rows=[];
  try{
    const raw=await fs.readFile(USAGE_FILE,'utf8');
    rows=raw.replaceAll(String.fromCharCode(92)+'n',String.fromCharCode(10)).split(String.fromCharCode(10)).filter(Boolean).slice(-10000).map(line=>{try{return JSON.parse(line)}catch{return null}}).filter(Boolean);
  }catch{}
  const recent=rows.filter(x=>Number.isFinite(Date.parse(x.at)));
  // Per-command throughput: aggregate estimated output tokens divided by the measured execution time of those commands.
  // This uses the same durationMs shown in Live Log (e.g. a 4000 ms command contributes 4 seconds).
  const speedRows=recent.filter(x=>Number.isFinite(Number(x.durationMs))&&Number(x.durationMs)>0&&Number.isFinite(Number(x.outputTokensEstimate))).slice(-20);
  const speedOutputTokens=speedRows.reduce((n,x)=>n+Math.max(0,Number(x.outputTokensEstimate)||0),0);
  const speedDurationMs=speedRows.reduce((n,x)=>n+Number(x.durationMs),0);
  const outputTokPerSec=speedDurationMs>0?Math.round((speedOutputTokens/(speedDurationMs/1000))*10)/10:0;
  const today=recent.filter(x=>localDay(x.at)===day);
  const lastSecond=recent.filter(x=>Date.parse(x.at)>=second);
  const last15Seconds=recent.filter(x=>Date.parse(x.at)>=now-15_000);
  const last30Seconds=recent.filter(x=>Date.parse(x.at)>=now-30_000);
  const last5Seconds=recent.filter(x=>Date.parse(x.at)>=now-5_000);
  const lastMinute=recent.filter(x=>Date.parse(x.at)>=minute);
  const lastFiveMinutes=recent.filter(x=>Date.parse(x.at)>=fiveMinute);
  const lastTenMinutes=recent.filter(x=>Date.parse(x.at)>=tenMinute);
  const lastHour=recent.filter(x=>Date.parse(x.at)>=hour);
  const last30=recent.filter(x=>Date.parse(x.at)>=windowStart);
  const errors=today.filter(x=>x.outcome==='error').length;
  const inputTokensToday=today.reduce((n,x)=>n+(Number(x.inputTokensEstimate)||0),0);
  const outputTokensToday=today.reduce((n,x)=>n+(Number(x.outputTokensEstimate)||0),0);
  const tokensToday=inputTokensToday+outputTokensToday;
  let sessionUsage={inputTokens:0,outputTokens:0,totalTokens:0,startedAt:null};
  try{sessionUsage=JSON.parse(await fs.readFile(SESSION_USAGE_FILE,'utf8'))}catch{}
  const durations=today.map(x=>Number(x.durationMs)||0);
  const counts={};
  for(const item of today)counts[item.tool]=(counts[item.tool]||0)+1;
  const topTools=Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,6).map(([tool,count])=>({tool,count}));
  const buckets=Array.from({length:60},(_,i)=>({minute:new Date(windowStart+(i+1)*60_000).toISOString(),count:0}));
  for(const item of lastHour){const index=Math.min(59,Math.max(0,Math.floor((Date.parse(item.at)-windowStart)/60_000)));buckets[index].count++;}
  const chartBuckets={};
  for(const [key,seconds] of Object.entries({hour:60,'10m':600,'5m':300,minute:60,'30s':30,'15s':15,'5s':5})){
    const size=Math.floor(3600/seconds),list=Array.from({length:size},(_,i)=>({time:new Date(windowStart+(i+1)*seconds*1000).toISOString(),count:0}));
    for(const item of lastHour){const index=Math.min(size-1,Math.max(0,Math.floor((Date.parse(item.at)-windowStart)/(seconds*1000))));list[index].count++;}
    chartBuckets[key]=list;
  }
  const minuteBuckets=Array.from({length:60},(_,i)=>({second:new Date(minute+(i+1)*1000).toISOString(),count:0}));
  for(const item of lastMinute){const index=Math.min(59,Math.max(0,Math.floor((Date.parse(item.at)-minute)/1000)));minuteBuckets[index].count++;}
const secondBuckets=Array.from({length:10},(_,i)=>({millisecond:new Date(second+(i+1)*100).toISOString(),count:0}));
  const fiveSecondStart=now-5_000;
  const fiveSecondBuckets=Array.from({length:5},(_,i)=>({second:new Date(fiveSecondStart+(i+1)*1000).toISOString(),count:0}));
  for(const item of last5Seconds){const index=Math.min(4,Math.max(0,Math.floor((Date.parse(item.at)-fiveSecondStart)/1000)));fiveSecondBuckets[index].count++;}
  const fiveMinuteBuckets=Array.from({length:60},(_,i)=>({second:new Date(fiveMinute+(i+1)*5_000).toISOString(),count:0}));
  for(const item of lastFiveMinutes){const index=Math.min(59,Math.max(0,Math.floor((Date.parse(item.at)-fiveMinute)/5_000)));fiveMinuteBuckets[index].count++;}
  const tenMinuteBuckets=Array.from({length:60},(_,i)=>({second:new Date(tenMinute+(i+1)*10_000).toISOString(),count:0}));
  for(const item of lastTenMinutes){const index=Math.min(59,Math.max(0,Math.floor((Date.parse(item.at)-tenMinute)/10_000)));tenMinuteBuckets[index].count++;}
  for(const item of lastSecond){const index=Math.min(9,Math.max(0,Math.floor((Date.parse(item.at)-second)/100)));secondBuckets[index].count++;}
  return {
    totalToday:today.length,
    lastSecond:lastSecond.length,
    last15Seconds:last15Seconds.length,
    last30Seconds:last30Seconds.length,
    last5Seconds:last5Seconds.length,
    lastMinute:lastMinute.length,
    lastHour:lastHour.length,
    successToday:today.length-errors,
    errorsToday:errors,
    inputTokensToday,outputTokensToday,tokensToday,tokenEstimate:true,outputTokPerSec,outputTokPerSecSamples:speedRows.length,outputTokPerSecDurationMs:speedDurationMs,outputTokPerSecBasis:'last_20_completed_commands_output_tokens_divided_by_sum_of_command_duration_ms',contextAvailable:true,contextUsed:Number(sessionUsage.totalTokens)||0,contextLimit:132000,contextBasis:'current_mcp_session_estimate',sessionStartedAt:sessionUsage.startedAt||null,contextNote:'ประมาณการ Token สะสมใน MCP Bridge session นี้ เทียบกับงบอ้างอิง 132K (ไม่ใช่ Context จริงของ ChatGPT)' ,
    avgDurationMs:durations.length?Math.round(durations.reduce((a,b)=>a+b,0)/durations.length):0,
    topTools,
    buckets,
    chartBuckets,
    minuteBuckets,
    secondBuckets,
    fiveSecondBuckets,
    recent:recent.slice(-20).reverse().map(x=>({at:x.at,tool:x.tool,durationMs:x.durationMs,outcome:x.outcome}))
  };
}
async function latencySummary(){
  let metrics='';
  try{const response=await fetch('http://127.0.0.1:'+TUNNEL_PORT+'/metrics',{signal:AbortSignal.timeout(1500)});if(response.ok)metrics=await response.text();}catch{}
  const histogram=(type)=>{
    const lines=metrics.split(/\r?\n/),label='latency_type="'+type+'"';
    const sumLine=lines.find(line=>line.startsWith('command_end_to_end_latency_milliseconds_sum{')&&line.includes(label));
    const countLine=lines.find(line=>line.startsWith('command_end_to_end_latency_milliseconds_count{')&&line.includes(label));
    const sum=sumLine?Number(sumLine.slice(sumLine.lastIndexOf(' ')+1)):NaN;
    const count=countLine?Number(countLine.slice(countLine.lastIndexOf(' ')+1)):0;
    return{count:Number.isFinite(count)?count:0,avgMs:count>0&&Number.isFinite(sum)?Math.round(sum/count):null};
  };
  let rows=[];
  try{const raw=await fs.readFile(USAGE_FILE,'utf8');rows=raw.split(/\r?\n/).filter(Boolean).slice(-10000).map(line=>{try{return JSON.parse(line)}catch{return null}}).filter(x=>x&&Number.isFinite(Date.parse(x.at))&&Date.parse(x.at)>=Date.now()-3600000&&Number.isFinite(Number(x.durationMs)));}catch{}
  const durations=rows.map(x=>Number(x.durationMs)).sort((a,b)=>a-b);
  const percentile=p=>durations.length?Math.round(durations[Math.min(durations.length-1,Math.ceil(durations.length*p)-1)]):null;
  const bridgeAvg=durations.length?Math.round(durations.reduce((a,b)=>a+b,0)/durations.length):null;
  const endToEnd=histogram('enqueue_to_response'),pollToResponse=histogram('poll_to_response');
  const tunnelEstimate=endToEnd.avgMs!==null&&bridgeAvg!==null?Math.max(0,endToEnd.avgMs-bridgeAvg):null;
  return{bridge:{count:durations.length,avgMs:bridgeAvg,p50Ms:percentile(.5),p95Ms:percentile(.95)},tunnel:{avgMs:tunnelEstimate,estimated:true},endToEnd:{...endToEnd,source:'tunnel-client metrics',scope:'since process start'},pollToResponse,updatedAt:new Date().toISOString(),note:'Tunnel estimate is End-to-end average minus recent Bridge execution average; samples are not correlated and it includes queue/transport overhead.'};
}
async function status(){
  const tunnelId=await getTunnelId();
  const ready=await probe(TUNNEL_PORT);
  const credentialFileExists=await Promise.all([CREDENTIAL,LEGACY_CREDENTIAL].map(file=>fs.access(file).then(()=>true).catch(()=>false))).then(results=>results.some(Boolean));
  const apiKeyMasked=credentialFileExists?await maskedCredential():'';
  const credentialConfigured=credentialFileExists&&Boolean(apiKeyMasked);
  const profileText=await fs.readFile(PROFILE,'utf8').catch(()=> '');
  const bridgeConfigured=profileText.includes('mcp:')&&profileText.includes('commands:')&&profileText.includes(BRIDGE_COMMAND);
  const serenaReady=bridgeConfigured?null:await probeSerena();
  const pid=ready?await getPid():0;
  const connectionState=ready?'Connected':reconnecting||reconnectTimer?'Reconnecting':lastTunnelError?'Error':'Disconnected';
  return{tunnelId,ready,running:ready,connectionState,autoReconnectEnabled,reconnectAttempt,reconnectMaxAttempts:12,lastTunnelError,pid:pid||null,credentialConfigured,serenaReady,bridgeConfigured,hostname:os.hostname(),profile:'remote-mcp',logFile:LOGFILE,setupRequired:!tunnelId||!credentialConfigured,apiKeyMasked};
}
async function ensureBridgeProfile(){
  const tunnelId=await getTunnelId();
  if(!tunnelId)throw Error('Save your Tunnel ID before starting the Tunnel Client');
  const original=await fs.readFile(PROFILE,'utf8').catch(error=>{if(error?.code==='ENOENT')return '';throw error;});
  const expected=BRIDGE_COMMAND,nl=String.fromCharCode(10);
  if(original.includes(expected)&&original.includes('mcp:')&&original.includes('commands:'))return{unchanged:true};
  const block=['mcp:','  commands:','    - channel: main','      command: '+JSON.stringify(expected)].join(nl)+nl;
  let updated;
  if(original){
    const index=original.indexOf('mcp:');
    if(index>=0){const backup=PROFILE+'.bak-bridge-'+new Date().toISOString().replaceAll(':','-').replaceAll('.','-');await fs.copyFile(PROFILE,backup);updated=original.slice(0,index)+block;}
    else updated=original.trimEnd()+nl+block;
  }else{
    updated=['config_version: 1','control_plane:','  base_url: "https://api.openai.com"','  tunnel_id: '+JSON.stringify(tunnelId),'  api_key: ""','health:','  listen_addr: "127.0.0.1:25836"','admin_ui:','  open_browser: false','log:','  level: info','  format: json'].join(nl)+nl+block;
  }
  await fs.mkdir(path.dirname(PROFILE),{recursive:true});
  const tmp=PROFILE+'.tmp-'+process.pid;
  await fs.writeFile(tmp,updated,{encoding:'utf8',flag:'w'});
  await fs.rename(tmp,PROFILE);
  return{created:!original,updated:true};
}
async function saveId(id){
  const original=await fs.readFile(PROFILE,'utf8').catch(error=>{if(error?.code==='ENOENT')return '';throw error;});
  const current=await getTunnelId();
  if(current===id)return{ok:true,unchanged:true,tunnelId:current};
  await fs.mkdir(path.dirname(PROFILE),{recursive:true});
  const nl=String.fromCharCode(10);let updated;
  if(!original){
    updated=['config_version: 1','control_plane:','  base_url: "https://api.openai.com"','  tunnel_id: '+JSON.stringify(id),'  api_key: ""','health:','  listen_addr: "127.0.0.1:25836"','admin_ui:','  open_browser: false','log:','  level: info','  format: json'].join(nl)+nl;
  }else{
    const backup=PROFILE+'.bak-'+new Date().toISOString().replaceAll(':','-').replaceAll('.','-');
    await fs.copyFile(PROFILE,backup);
    const lines=original.split(nl);let index=lines.findIndex(x=>x.trimStart().startsWith('tunnel_id:'));
    if(index>=0)lines[index]=lines[index].slice(0,lines[index].indexOf(':')+1)+' '+JSON.stringify(id);
    else{const base=lines.findIndex(x=>x.trimStart().startsWith('base_url:'));if(base<0)throw Error('Could not find control_plane.base_url in Tunnel profile');lines.splice(base+1,0,'  tunnel_id: '+JSON.stringify(id));}
    updated=lines.join(nl);
  }
  const tmp=PROFILE+'.tmp-'+process.pid;
  await fs.writeFile(tmp,updated,{encoding:'utf8',flag:'w'});
  await fs.rename(tmp,PROFILE);
  return{ok:true,tunnelId:id,created:!original};
}
const app=http.createServer(async(req,res)=>{
  if(!allowed(req))return send(res,403,{error:'Local access only'});
  if(req.method==='GET'&&['/','/ui','/ui/'].includes(req.url))return send(res,200,await fs.readFile(path.join(ROOT,'index.html'),'utf8'),'text/html; charset=utf-8');
  try{
    if(req.method==='GET'&&req.url==='/api/status')return send(res,200,await status());
    if(req.method==='GET'&&req.url==='/api/latency')return send(res,200,await latencySummary());
    if(req.method==='GET'&&req.url==='/api/usage')return send(res,200,await usageSummary());
    if(req.method==='POST'&&req.url==='/api/context/reset'){const reset={startedAt:new Date().toISOString(),inputTokens:0,outputTokens:0,totalTokens:0};await fs.mkdir(STORE,{recursive:true});await fs.writeFile(SESSION_USAGE_FILE,JSON.stringify(reset),'utf8');pushUpdate('usage');return send(res,200,{ok:true,...reset});}
    if(req.method==='GET'&&req.url==='/api/logs')return send(res,200,{items:await liveLogs()});
    if(req.method==='GET'&&req.url==='/api/log-stream'){
      res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
      const nl=String.fromCharCode(10);res.write('retry: 1000'+nl+nl);sseClients.add(res);res.write('event: update'+nl+'data: '+JSON.stringify({kind:'initial',at:new Date().toISOString()})+nl+nl);
      const heartbeat=setInterval(()=>{try{res.write(': ping'+String.fromCharCode(10)+String.fromCharCode(10))}catch{}},15000);
      req.on('close',()=>{clearInterval(heartbeat);sseClients.delete(res)});return;
    }
    if(req.method==='POST'&&req.url==='/api/credential'){
      const b=await readBody(req),key=String(b.apiKey||'').trim();
      if(key.length<20||key.length>4096)return send(res,400,{error:'API Key à¹„à¸¡à¹ˆà¸–à¸¹à¸à¸•à¹‰à¸­à¸‡'});
      await encryptKey(key);
      credentialMaskCache=key.length>8?key.slice(0,3)+'...'+key.slice(-4):'••••';credentialMaskLoaded=true;
      return send(res,200,{ok:true,credentialConfigured:true,apiKeyMasked:credentialMaskCache});
    }
    if(req.method==='POST'&&req.url==='/api/tunnel-id'){
      const b=await readBody(req),id=String(b.tunnelId||'').trim();
      if(!/^tunnel_[A-Za-z0-9_-]{8,120}$/.test(id))return send(res,400,{error:'à¸£à¸¹à¸›à¹à¸šà¸š Tunnel ID à¹„à¸¡à¹ˆà¸–à¸¹à¸à¸•à¹‰à¸­à¸‡'});
      return send(res,200,await saveId(id));
    }
    if(req.method==='POST'&&req.url==='/api/start'){
      if(actionBusy||reconnecting||busy)throw Error('A Tunnel start/restart/stop action is already in progress');
      actionBusy=true;
      try{autoReconnectEnabled=true;cancelReconnect();await saveReconnectPreference();await logEvent('info','Start Tunnel requested · Auto Reconnect enabled');const result=await startTunnel();await logEvent('success',result.alreadyRunning?'Tunnel already running':'Tunnel is ready');return send(res,200,{...result,autoReconnectEnabled:true});}finally{actionBusy=false;}
    }
    if(req.method==='POST'&&req.url==='/api/stop'){
      if(actionBusy||reconnecting||busy)throw Error('A Tunnel start/restart/stop action is already in progress');
      actionBusy=true;
      try{autoReconnectEnabled=false;cancelReconnect();lastTunnelError='';await saveReconnectPreference();await logEvent('warning','Stop Tunnel requested · Auto Reconnect disabled');const result=await stopTunnel();await logEvent(result?'success':'error',result?'Tunnel stopped':'Tunnel stop failed');return send(res,200,{ok:result,autoReconnectEnabled:false});}finally{actionBusy=false;}
    }
    if(req.method==='POST'&&req.url==='/api/restart'){
      if(actionBusy||reconnecting||busy)throw Error('A Tunnel start/restart/stop action is already in progress');
      actionBusy=true;
      try{autoReconnectEnabled=true;cancelReconnect();await saveReconnectPreference();await logEvent('info','Restart Tunnel requested · Auto Reconnect enabled');await stopTunnel();const result=await startTunnel();await logEvent('success','Tunnel restarted and ready');return send(res,200,{...result,autoReconnectEnabled:true});}finally{actionBusy=false;}
    }
    return send(res,404,{error:'Not found'});
  }catch(e){
    const safe=String(e?.message||'à¹€à¸à¸´à¸”à¸‚à¹‰à¸­à¸œà¸´à¸”à¸žà¸¥à¸²à¸”').replace(/sk-[A-Za-z0-9_-]+/g,'[REDACTED]').replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]');
    await logEvent('error',safe);
    return send(res,500,{error:safe});
  }
});
app.listen(PORT,HOST,async()=>{await fs.mkdir(STORE,{recursive:true}).catch(()=>{});await loadReconnectPreference();try{watch(STORE,(_event,file)=>{const name=String(file||'');if(name==='usage.jsonl'||name==='session-usage.json')pushUpdate('usage');else if(name==='activity.jsonl'||name==='tunnel-client.log')pushUpdate('logs')})}catch{}if(autoReconnectEnabled&&!await probe(TUNNEL_PORT))scheduleReconnect('Dashboard startup detected a disconnected Tunnel');console.log('Tunnel Dashboard ready at http://'+HOST+':'+PORT)});


