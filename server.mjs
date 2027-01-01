import http from 'node:http';
import {randomUUID,createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import {watch} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawn,execFileSync} from 'node:child_process';
import {createTunnelManager} from './multi-tunnel.mjs';
import {createClaudeBridgeSupervisor} from './claude-bridge-supervisor.mjs';
import {createAICollaboration} from './ai-collaboration.mjs';
import { appendRotatingJsonl } from './remote-mcp-bridge/activity-log.mjs';
import {createJsonlRecordReader} from './incremental-jsonl.mjs';
import { resolveBridgeStatus } from './bridge-readiness.mjs';

const ROOT=path.dirname(fileURLToPath(import.meta.url));
const DASHBOARD_VERSION=JSON.parse((await fs.readFile(path.join(ROOT,'package.json'),'utf8')).replace(String.fromCharCode(0xFEFF), '')).version;
const HOST='127.0.0.1',PORT=3211,TUNNEL_PORT=25836;
const PROFILE=path.join(process.env.APPDATA||'','tunnel-client','remote-mcp.yaml');
const EXE=path.join(process.env.APPDATA||'','MCPAIPluginTunnelManagerFlutter','bin','tunnel-client.exe');
const BUNDLED_TUNNEL=path.join(ROOT,'remote-mcp-bridge','vendor','tunnel-client','tunnel-client.exe');
const STORE=path.join(process.env.APPDATA||'','TunnelDashboard');
const MEMORY_PROJECT = process.env.TUNNEL_DASHBOARD_MEMORY_PROJECT
  ? path.resolve(process.env.TUNNEL_DASHBOARD_MEMORY_PROJECT)
  : (existsSync(path.join(ROOT, 'runtime', 'node.exe'))
      ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'TunnelDashboard', 'memory')
      : ROOT);
async function ensureMemoryDefaults() {
  const defaultBase = path.join(ROOT, 'docs', 'ai-memory');
  const targetBase = path.join(MEMORY_PROJECT, 'docs', 'ai-memory');
  if (path.resolve(defaultBase) === path.resolve(targetBase)) return;
  if (!existsSync(defaultBase)) return;
  await fs.mkdir(targetBase, { recursive: true });
  await fs.cp(defaultBase, targetBase, { recursive: true, force: false, errorOnExist: false });
}
await ensureMemoryDefaults();
process.env.TUNNEL_DASHBOARD_MEMORY_PROJECT = MEMORY_PROJECT;
const LOCAL_STORE=path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'TunnelDashboard');
const CREDENTIAL=path.join(LOCAL_STORE,'api-key.dpapi');
const AI_CREDENTIAL=path.join(LOCAL_STORE,'ai-model-key.dpapi');
const AI_CONFIG=path.join(LOCAL_STORE,'ai-activity-config.json');
const AI_KEYS_FILE=path.join(LOCAL_STORE,'ai-activity-keys.json');
const AI_ACTIVITY_STATE_FILE=path.join(STORE,'ai-reasoning-jobs.json');
const AI_REASONING_STATE_FILE=path.join(LOCAL_STORE,'ai-reasoning-state.json');
const AI_AGENTS_FILE=path.join(LOCAL_STORE,'ai-collaboration-agents.json');
const aiCollaboration=createAICollaboration({file:AI_AGENTS_FILE,resolveKey:async id=>{try{return await readAIKeyEntry(id);}catch{return '';}}});
const AI_PROVIDERS={openai:{name:'OpenAI',baseUrl:'https://api.openai.com/v1',model:'gpt-4.1-mini',keyUrl:'https://platform.openai.com/api-keys'},groq:{name:'Groq',baseUrl:'https://api.groq.com/openai/v1',model:'llama-3.3-70b-versatile',keyUrl:'https://console.groq.com/keys'},openrouter:{name:'OpenRouter',baseUrl:'https://openrouter.ai/api/v1',model:'openai/gpt-4o-mini',keyUrl:'https://openrouter.ai/keys'},deepseek:{name:'DeepSeek',baseUrl:'https://api.deepseek.com/v1',model:'deepseek-chat',keyUrl:'https://platform.deepseek.com/api_keys'},mistral:{name:'Mistral',baseUrl:'https://api.mistral.ai/v1',model:'mistral-small-latest',keyUrl:'https://console.mistral.ai/api-keys'},together:{name:'Together AI',baseUrl:'https://api.together.xyz/v1',model:'meta-llama/Llama-3.3-70B-Instruct-Turbo',keyUrl:'https://api.together.ai/settings/api-keys'},gemini:{name:'Google Gemini',baseUrl:'https://generativelanguage.googleapis.com/v1beta',model:'gemini-3.5-flash-lite',keyUrl:'https://aistudio.google.com/apikey'},lmstudio:{name:'LM Studio',baseUrl:'http://localhost:1234/v1',model:'',keyUrl:''},custom:{name:'Custom (OpenAI-compatible)',baseUrl:'',model:'',keyUrl:''}};
const LEGACY_CREDENTIAL=path.join(STORE,'api-key.dpapi');
const PIDFILE=path.join(STORE,'tunnel-client.pid');
const RECONNECT_FILE=path.join(STORE,'auto-reconnect.json');
const LOGFILE=path.join(STORE,'tunnel-client.log');
const USAGE_FILE=path.join(STORE,'usage.jsonl');
const SESSION_USAGE_FILE=path.join(STORE,'session-usage.json');
const BRIDGE_STATUS_FILE=path.join(STORE,'bridge-status.json');
const STARTUP_STATE_FILE=path.join(STORE,'startup-state.json');
let startupId='',startupStage='idle',startupDetail='Waiting for startup';
const ACTIVITY_FILE=path.join(STORE,'activity.jsonl');
const EVENT_FILE=path.join(STORE,'dashboard-events.jsonl');
const API_REQUEST_LOG_FILE=path.join(STORE,'api-requests.jsonl');
const LOG_CLEAR_FILE=path.join(STORE,'live-log-cleared-at.json');
const BRIDGE_TOOLS_FILE=path.join(STORE,'bridge-tools.json');
const BRIDGE_ENTRY=path.join(ROOT,'remote-mcp-bridge','index.mjs');
const BRIDGE_COMMAND='"'+process.execPath.replace(/\\/g,'/')+'" "'+BRIDGE_ENTRY.replace(/\\/g,'/')+'"';
const SERENA_EXE=path.join(os.homedir(),'.local','bin','serena.exe');
const UV_EXE=path.join(os.homedir(),'.local','bin','uv.exe');
const SERENA_CONFIG=path.join(STORE,'serena-project.json');
const DASHBOARD_SETTINGS_FILE=path.join(STORE,'dashboard-settings.json');
const TRAY_ENABLED_FILE=path.join(STORE,'tray-enabled.txt');
const multiTunnel=createTunnelManager({store:STORE,localStore:LOCAL_STORE,legacyProfile:PROFILE,legacyCredential:CREDENTIAL,tunnelExe:EXE,bridgeCommand:BRIDGE_COMMAND,project:getSerenaProject,serenaExe:SERENA_EXE,legacyStartupId:()=>startupId});
const claudeBridgeSupervisor=createClaudeBridgeSupervisor({entry:BRIDGE_ENTRY,root:ROOT,dataRoot:STORE,serenaExe:SERENA_EXE,serenaEnabled:isSerenaEnabled,project:getSerenaProject,logFile:path.join(STORE,'logs','claude-mcp-bridge.log'),isTunnelReady:async()=>{if(await probe(TUNNEL_PORT))return true;try{return (await multiTunnel.list()).some(item=>item.running);}catch{return false;}}});
let serenaInstallState='idle',serenaInstallStage='idle',serenaInstallMessage='',serenaInstallPromise=null;
let uvInstallState='idle',uvInstallMessage='',uvInstallPromise=null;

let busy=false;
let actionBusy=false;
let shutdownPromise=null;
let credentialMaskCache='',credentialMaskLoaded=false;
let autoReconnectEnabled=false,reconnectTimer=null,reconnectAttempt=0,reconnecting=false,lastTunnelError='';
let healthCheckInFlight=false,healthFailureCount=0,bridgeNotReadySince=0,bridgeWarningLogged=false;
const HEALTH_FAILURE_THRESHOLD=3;
const reconnectDelays=[5000,10000,20000,40000,60000];
async function saveReconnectPreference(){await fs.mkdir(STORE,{recursive:true});await fs.writeFile(RECONNECT_FILE,JSON.stringify({enabled:autoReconnectEnabled,updatedAt:new Date().toISOString()}),'utf8');}
async function loadReconnectPreference(){try{const saved=JSON.parse(await fs.readFile(RECONNECT_FILE,'utf8'));autoReconnectEnabled=saved.enabled===true;}catch{autoReconnectEnabled=false;}}
function cancelReconnect(){if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null;}reconnecting=false;reconnectAttempt=0;}
async function setStartupStage(stage,detail=''){startupStage=stage;startupDetail=String(detail||'');if(!startupId)startupId=randomUUID();await fs.mkdir(STORE,{recursive:true});const tmp=STARTUP_STATE_FILE+'.tmp-'+process.pid;await fs.writeFile(tmp,JSON.stringify({startupId,stage,detail:startupDetail,updatedAt:new Date().toISOString()}),'utf8');await fs.rename(tmp,STARTUP_STATE_FILE);pushUpdate('status');}
async function readDashboardSettings(){let saved={};try{saved=JSON.parse(await fs.readFile(DASHBOARD_SETTINGS_FILE,'utf8'));}catch{}return{serenaEnabled:saved.serenaEnabled!==false,retentionDays:[7,30].includes(Number(saved.retentionDays))?Number(saved.retentionDays):30,trayEnabled:saved.trayEnabled===true,nativeCaptureEnabled:saved.nativeCaptureEnabled!==false};}
async function renameWithRetry(from,to){for(let attempt=0;;attempt++){try{await fs.rename(from,to);return;}catch(error){if(attempt>=4||!['EPERM','EBUSY','EACCES'].includes(error?.code))throw error;await new Promise(resolve=>setTimeout(resolve,50));}}}
async function applyDashboardSettings(settings){process.env.TUNNEL_DASHBOARD_SERENA_ENABLED=settings.serenaEnabled?'1':'0';await fs.mkdir(STORE,{recursive:true});const tmp=DASHBOARD_SETTINGS_FILE+'.tmp-'+process.pid;await fs.writeFile(tmp,JSON.stringify({...settings,updatedAt:new Date().toISOString()}),'utf8');await renameWithRetry(tmp,DASHBOARD_SETTINGS_FILE);await fs.writeFile(TRAY_ENABLED_FILE,settings.trayEnabled?'true':'false','utf8');if(!settings.trayEnabled)stopTrayController();}
function stopTrayController(){if(process.platform!=='win32')return;const target=path.join(ROOT,'scripts','TunnelDashboard-Tray.ps1').replace(/'/g,"''"),command=String.raw`$target=[IO.Path]::GetFullPath('${target}');Get-CimInstance Win32_Process | Where-Object { if($_.Name -ne 'powershell.exe' -or -not $_.CommandLine -or $_.ProcessId -eq $PID){return};$filePos=$_.CommandLine.IndexOf('-File ',[StringComparison]::OrdinalIgnoreCase);$pathPos=$_.CommandLine.IndexOf($target,[StringComparison]::OrdinalIgnoreCase);$filePos -ge 0 -and $pathPos -gt $filePos } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;try{execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,stdio:'ignore',timeout:5000});}catch{}}
async function previewLogArchives(retentionDays=30){const cutoff=Date.now()-retentionDays*86400000,files=[];let allBytes=0,eligibleBytes=0;try{for(const name of await fs.readdir(STORE)){if(!name.startsWith('activity.')||!name.endsWith('.jsonl')||!/^[0-9]{4}/.test(name.slice(9)))continue;const full=path.join(STORE,name),stat=await fs.stat(full).catch(()=>null);if(!stat?.isFile())continue;allBytes+=stat.size;if(stat.mtimeMs<cutoff){eligibleBytes+=stat.size;files.push({name,size:stat.size,modifiedAt:stat.mtime.toISOString()});}}}catch{}return{retentionDays,archiveCount:files.length,deleteCount:files.length,totalBytes:eligibleBytes,totalBytesAllArchives:allBytes,files};}
async function isSerenaEnabled(){return (await readDashboardSettings()).serenaEnabled;}
async function readBridgeStatus(){
  if(!startupId)return null;
  const [marker,catalog]=await Promise.all([
    fs.readFile(BRIDGE_STATUS_FILE,'utf8').then(JSON.parse).catch(()=>null),
    fs.readFile(BRIDGE_TOOLS_FILE,'utf8').then(JSON.parse).catch(()=>null)
  ]);
  return resolveBridgeStatus({marker,catalog,startupId,serenaEnabled:await isSerenaEnabled(),pidAlive:pid=>{try{process.kill(pid,0);return true;}catch{return false;}}});
}
async function bridgeStatusReady(v){if(!(v?.ready===true&&Number(v.toolsCount)>0))return false;if(await isSerenaEnabled())return Array.isArray(v.upstreams)&&v.upstreams.some(x=>x.name==='Serena'&&x.connected===true&&Number(x.tools)>0);return true;}
function toolCountSuffix(count,upstreams){const total=Number(count)||0;const serena=Number((upstreams||[]).find(item=>item&&item.name==='Serena')?.tools)||0;return ' (Serena '+serena+' + Bridge '+Math.max(0,total-serena)+')';}
async function isBridgeReady(){return bridgeStatusReady(await readBridgeStatus());}
async function isTunnelFullyReady(){return await probe(TUNNEL_PORT,'/readyz',5000)&&await isBridgeReady();}
async function waitForBridgeReady(timeoutMs=90000){const end=Date.now()+timeoutMs;while(Date.now()<end){const v=await readBridgeStatus();if(await bridgeStatusReady(v))return v;if(v?.ready===false&&await isSerenaEnabled())throw Error(v.error||'Bridge started but Serena returned no MCP tools.');if(!(await probe(TUNNEL_PORT)))throw Error('Tunnel Client stopped while waiting for Bridge tools.');await new Promise(r=>setTimeout(r,500));}throw Error('Timed out waiting for Bridge MCP tools after 90 seconds. Check '+LOGFILE);}
function scheduleReconnect(reason='Tunnel connection lost'){
  if(!autoReconnectEnabled||reconnectTimer||reconnecting||actionBusy||busy)return;
  if(reconnectAttempt>=12){lastTunnelError='Auto Reconnect stopped after 12 unsuccessful attempts';logEvent('error',lastTunnelError);return;}
  const baseDelay=reconnectDelays[Math.min(reconnectAttempt,reconnectDelays.length-1)];
  const delay=Math.round(baseDelay*(0.8+Math.random()*0.4));
  reconnectAttempt++;
  logEvent('warning',reason+' — retry '+reconnectAttempt+'/12 in '+Math.round(delay/1000)+'s');
  reconnectTimer=setTimeout(async()=>{
    reconnectTimer=null;
    if(!autoReconnectEnabled||actionBusy)return;
    reconnecting=true;
    try{
      if(await isTunnelFullyReady()){reconnectAttempt=0;healthFailureCount=0;lastTunnelError='';await logEvent('success','Tunnel and Bridge/Serena tools recovered');return;}
      if(!autoReconnectEnabled||actionBusy)return;
      if(await probe(TUNNEL_PORT,'/readyz',5000)){await logEvent('warning','Tunnel is still listening but Bridge/Serena is not ready; leaving the active Tunnel session untouched to avoid an unnecessary session reset.');return;}
      await logEvent('info','Auto Reconnect attempt '+reconnectAttempt+'/12');
      await startTunnel({automatic:true});
      reconnectAttempt=0;healthFailureCount=0;lastTunnelError='';
    }catch(error){lastTunnelError=String(error?.message||error);await logEvent('error','Auto Reconnect failed: '+lastTunnelError.slice(0,180));}
    finally{reconnecting=false;if(autoReconnectEnabled&&!(await probe(TUNNEL_PORT,'/readyz',5000)))scheduleReconnect('Tunnel listener is unavailable');}
  },delay);
}
const sseClients=new Set();
let healthCheckTimer=null;
function scheduleHealthCheck(){if(healthCheckTimer)clearTimeout(healthCheckTimer);healthCheckTimer=null;if(!autoReconnectEnabled)return;healthCheckTimer=setTimeout(runHealthCheck,sseClients.size?15000:30000);healthCheckTimer.unref?.();}
async function runHealthCheck(){healthCheckTimer=null;if(!autoReconnectEnabled)return;if(actionBusy||busy||reconnecting||healthCheckInFlight){scheduleHealthCheck();return;}healthCheckInFlight=true;try{const tunnelUp=await probe(TUNNEL_PORT,'/readyz',5000);if(tunnelUp){healthFailureCount=0;if(await isBridgeReady()){bridgeNotReadySince=0;bridgeWarningLogged=false;if(reconnectAttempt||reconnectTimer){cancelReconnect();lastTunnelError='';logEvent('success','Tunnel and MCP Bridge are healthy');}}else if(!bridgeNotReadySince){bridgeNotReadySince=Date.now();}else if(!bridgeWarningLogged&&Date.now()-bridgeNotReadySince>=60000){bridgeWarningLogged=true;lastTunnelError='Tunnel is listening, but Bridge/Serena is not ready. Automatic recovery will not stop the active Tunnel session.';logEvent('warning',lastTunnelError);}return;}bridgeNotReadySince=0;bridgeWarningLogged=false;healthFailureCount++;if(healthFailureCount>=HEALTH_FAILURE_THRESHOLD)scheduleReconnect('Tunnel listener failed '+healthFailureCount+' consecutive health checks');}finally{healthCheckInFlight=false;scheduleHealthCheck();}}
scheduleHealthCheck();
let currentActivity={state:'waiting',message:'Dashboard started; waiting for activity',at:new Date().toISOString()};
function pushUpdate(kind='logs'){const nl=String.fromCharCode(10),payload='event: update'+nl+'data: '+JSON.stringify({kind,at:new Date().toISOString()})+nl+nl;for(const client of sseClients){try{client.write(payload)}catch{sseClients.delete(client)}}}
let logUpdateTimer=null;function scheduleLogUpdate(){if(!sseClients.size||logUpdateTimer)return;logUpdateTimer=setTimeout(()=>{logUpdateTimer=null;if(sseClients.size)pushUpdate('logs');},800);logUpdateTimer.unref?.();}const watchedLogFiles=new Set(['tunnel-client.log','activity.jsonl','dashboard-events.jsonl']);
let storeLogWatcher=null;
const tunnelLogWatchers=new Map();
function watchLiveLogFiles(){if(!storeLogWatcher){try{storeLogWatcher=watch(STORE,{persistent:false},(_event,filename)=>{if(watchedLogFiles.has(String(filename||'')))scheduleLogUpdate();});storeLogWatcher.on('error',()=>{storeLogWatcher=null;});}catch{storeLogWatcher=null;}}void watchTunnelLogFiles();}
// Each non-legacy Tunnel writes into its own instance folder, so every folder needs its own watcher (fs.watch is not recursive on Windows).
async function watchTunnelLogFiles(){
  let sources=[];
  try{sources=await multiTunnelLogSources();}catch{return;}
  for(const source of sources){
    if(tunnelLogWatchers.has(source.id))continue;
    try{
      const watcher=watch(source.directory,{persistent:false},(_event,filename)=>{const name=String(filename||'');if(name==='activity.jsonl'||name==='tunnel-client.log')scheduleLogUpdate();});
      watcher.on('error',()=>{tunnelLogWatchers.delete(source.id);});
      tunnelLogWatchers.set(source.id,watcher);
    }catch{}
  }
}


function send(res,code,body,type='application/json; charset=utf-8'){
  res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
  res.end(type.startsWith('application/json')?JSON.stringify(body):body);
}
function allowed(req){
  const h=req.headers.host||'',o=req.headers.origin;
  return ['127.0.0.1:3211','localhost:3211'].includes(h)&&(!o||['http://127.0.0.1:3211','http://localhost:3211'].includes(o));
}
async function readBody(req){
  const MAX_BODY_BYTES=256*1024;
  const declared=Number(req.headers['content-length']||0);
  if(declared>MAX_BODY_BYTES){req.resume();const error=Error('Request too large');error.statusCode=413;throw error}
  const chunks=[];let total=0,tooLarge=false;
  for await(const chunk of req){total+=chunk.length;if(total>MAX_BODY_BYTES){tooLarge=true;continue}if(!tooLarge)chunks.push(chunk)}
  if(tooLarge){const error=Error('Request too large');error.statusCode=413;throw error}
  const raw=Buffer.concat(chunks,total).toString('utf8');
  const parsed=JSON.parse(raw||'{}');
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('JSON object required');
  return parsed;
}
async function getTunnelId(){
  let t='';
  try{t=await fs.readFile(PROFILE,'utf8')}catch(error){if(error?.code==='ENOENT')return '';throw error;}
  const nl=String.fromCharCode(10),line=t.split(nl).map(x=>x.replaceAll(String.fromCharCode(13),'')).find(x=>x.trimStart().startsWith('tunnel_id:'));
  return line?line.slice(line.indexOf(':')+1).trim().replaceAll('"','').replaceAll("'",''):'';
}
async function probe(port,route='/readyz',timeoutMs=5000){
  try{
    const r=await fetch('http://127.0.0.1:'+port+route,{signal:AbortSignal.timeout(timeoutMs)});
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
    input,encoding:'utf8',windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,TUNNEL_DASHBOARD_EXE:EXE,TUNNEL_DASHBOARD_ROOT:ROOT,TUNNEL_DASHBOARD_ROOT_PID:String(process.pid)}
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
      throw Error("No usable API Key is saved for this Windows device. Enter and save this device's API Key in Dashboard Settings. Credential files from another device cannot be decrypted.");
    }
  }
}
async function maskedCredential(){
  if(credentialMaskLoaded)return credentialMaskCache;
  credentialMaskLoaded=true;
  try{const key=await decryptKey();credentialMaskCache=key.length>8?key.slice(0,3)+'...'+key.slice(-4):'••••';}catch{credentialMaskCache='';}
  return credentialMaskCache;
}
function detectAIProvider(baseUrl){
  const host=new URL(baseUrl).hostname.toLowerCase();
  if(host==='api.openai.com'||host.endsWith('.openai.azure.com'))return 'openai';
  if(host.endsWith('groq.com'))return 'groq';
  if(host.endsWith('openrouter.ai'))return 'openrouter';
  if(host.endsWith('deepseek.com'))return 'deepseek';
  if(host.endsWith('mistral.ai'))return 'mistral';
  if(host.endsWith('together.xyz')||host.endsWith('together.ai'))return 'together';
  if(host==='generativelanguage.googleapis.com')return 'gemini';
  const parsed=new URL(baseUrl);if(parsed.port==='1234'&&isLocalAIHost(host))return 'lmstudio';
  return 'custom';
}
function isLocalAIHost(hostname){
  const host=String(hostname||'').toLowerCase().replace(/^\[|\]$/g,'').replace(/\.$/,'');
  if(host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local')||host==='host.docker.internal'||host==='host.containers.internal'||host==='::1'||host.startsWith('fc')||host.startsWith('fd')||host.startsWith('fe80:'))return true;
  const parts=host.split('.');const octets=parts.map(Number);
  if(octets.length!==4||octets.some((n,i)=>!/^\d+$/.test(parts[i])||n<0||n>255))return false;
  return octets[0]===10||octets[0]===127||(octets[0]===172&&octets[1]>=16&&octets[1]<=31)||(octets[0]===192&&octets[1]===168)||(octets[0]===169&&octets[1]===254);
}
function isLocalAIEndpoint(baseUrl){try{const url=new URL(baseUrl);return url.protocol==='http:'&&isLocalAIHost(url.hostname);}catch{return false;}}
function aiProviderConfig(config={}) {
  const fallbackBaseUrl=config.baseUrl===undefined?(AI_PROVIDERS[config.provider]?.baseUrl||AI_PROVIDERS.openai.baseUrl):config.baseUrl;
  let baseUrl=String(fallbackBaseUrl??'').trim().replace(/\/+$/,'');
  let parsed;try{parsed=new URL(baseUrl);}catch{throw Error('Enter a valid AI provider URL (for example https://api.example.com/v1 or http://localhost:11434/v1).');}
  const secure=parsed.protocol==='https:';
  const localHttp=parsed.protocol==='http:'&&isLocalAIHost(parsed.hostname);
  if(localHttp&&(!parsed.pathname||parsed.pathname==='/')){parsed.pathname='/v1';baseUrl=parsed.toString().replace(/\/+$/,'');}
  if(!parsed.hostname||parsed.username||parsed.password||(!secure&&!localHttp))throw Error('Remote AI providers must use HTTPS. HTTP is allowed only for localhost or a private local network URL.');
  const provider=detectAIProvider(baseUrl),preset=AI_PROVIDERS[provider],model=String(config.model??preset.model??'').trim();
  if(model.length>160)throw Error('AI model must be 160 characters or fewer');
  return {provider,baseUrl,model,thinkMode:config.thinkMode===true,effort:['low','medium','high'].includes(config.effort)?config.effort:'medium'};
}
async function readAIConfig(){try{return aiProviderConfig(JSON.parse(await fs.readFile(AI_CONFIG,'utf8')));}catch(error){if(error.code==='ENOENT')return aiProviderConfig();throw error;}}
async function saveAIConfig(config){const value=aiProviderConfig(config);await fs.mkdir(LOCAL_STORE,{recursive:true});const tmp=AI_CONFIG+'.tmp-'+process.pid;await fs.writeFile(tmp,JSON.stringify(value,null,2),{encoding:'utf8',mode:0o600});await fs.rename(tmp,AI_CONFIG);return value;}
function aiReasoningCapabilities(provider,model){
  const id=String(model||'').toLowerCase();
  if(provider==='gemini'&&/^gemini-3(?:[.-]|$)/.test(id))return {thinkMode:true,efforts:['low','medium','high'],kind:'gemini3'};
  if(provider==='gemini'&&/^gemini-2\\.5(?:[.-]|$)/.test(id))return {thinkMode:true,efforts:['low','medium','high'],kind:'gemini25'};
  if(provider==='lmstudio'&&/^qwen3(?:[.-]|$)/.test(id))return {thinkMode:true,efforts:[],kind:'qwen-local'};
  if(provider==='deepseek'&&/(reasoner|r1)/.test(id))return {thinkMode:false,efforts:[],kind:'always-on'};
  if(['openai','openrouter','custom','groq','together'].includes(provider)&&/(o[134](?:[-.]|$)|gpt-5(?:[-.]|$))/.test(id))return {thinkMode:true,efforts:['low','medium','high'],kind:'openai-compatible'};
  if(provider==='openrouter'&&/(deepseek-r1|qwq|qwen.*reason)/.test(id))return {thinkMode:false,efforts:[],kind:'always-on'};
  return {thinkMode:false,efforts:[],kind:'unsupported'};
}
function aiCredentialPath(provider){return provider==='openai'?AI_CREDENTIAL:path.join(LOCAL_STORE,'ai-model-key-'+provider+'.dpapi');}
async function saveAIKey(key,provider='openai'){
  if(!AI_PROVIDERS[provider])throw Error('Unsupported AI provider');await fs.mkdir(LOCAL_STORE,{recursive:true});
  const script="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$v=[Console]::In.ReadToEnd();$bytes=[Text.Encoding]::UTF8.GetBytes($v);$protected=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine);[Console]::Out.Write('TDAI1:'+[Convert]::ToBase64String($protected))";
  const encrypted=ps(script,key);if(!encrypted.startsWith('TDAI1:')||encrypted.length<20)throw Error('Could not encrypt AI API Key with Windows DPAPI');
  const credential=aiCredentialPath(provider),tmp=credential+'.tmp-'+process.pid;await fs.writeFile(tmp,encrypted,{encoding:'utf8',mode:0o600});await fs.rename(tmp,credential);
}
async function readAIKey(provider='openai'){
  let credential=aiCredentialPath(provider);
  if(!(await fs.access(credential).then(()=>true).catch(()=>false))&&provider!=='custom'&&await fs.access(aiCredentialPath('custom')).then(()=>true).catch(()=>false))credential=aiCredentialPath('custom');
  const script="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$v=[IO.File]::ReadAllText($env:TUNNEL_DASHBOARD_CREDENTIAL).Trim();if(!$v.StartsWith('TDAI1:')){throw 'Invalid AI credential format'};$blob=[Convert]::FromBase64String($v.Substring(6));$plain=[Security.Cryptography.ProtectedData]::Unprotect($blob,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine);[Console]::Out.Write([Text.Encoding]::UTF8.GetString($plain))";
  return execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,env:{...process.env,TUNNEL_DASHBOARD_CREDENTIAL:credential},stdio:['ignore','pipe','pipe']}).trim();
}
async function hasAIKey(provider){const paths=provider==='custom'?[aiCredentialPath('custom')]:[aiCredentialPath(provider),aiCredentialPath('custom')];for(const credential of paths){try{await fs.access(credential);return true;}catch{}}return false;}
async function readAIKeyEntries(){try{const value=JSON.parse(await fs.readFile(AI_KEYS_FILE,'utf8'));return Array.isArray(value.keys)?value:{keys:[],activeKeyId:''};}catch(error){if(error.code==='ENOENT')return {keys:[],activeKeyId:''};throw error;}}
async function ensureLegacyAIKeyEntries(){const state=await readAIKeyEntries();let changed=false;for(const provider of Object.keys(AI_PROVIDERS)){const credential=aiCredentialPath(provider);if(!await fs.access(credential).then(()=>true).catch(()=>false))continue;if(state.keys.some(item=>item.legacyProvider===provider||item.id==='legacy-'+provider))continue;const entry={id:'legacy-'+provider,label:AI_PROVIDERS[provider].name+' (Existing Key)',provider,baseUrl:AI_PROVIDERS[provider].baseUrl,storage:'legacy',legacyProvider:provider,createdAt:new Date().toISOString()};state.keys.push(entry);if(!state.activeKeyId&&provider===(await readAIConfig()).provider)state.activeKeyId=entry.id;changed=true;}if(changed)await writeAIKeyEntries(state);return state;}
async function writeAIKeyEntries(value){await fs.mkdir(LOCAL_STORE,{recursive:true});const tmp=AI_KEYS_FILE+'.tmp-'+process.pid;await fs.writeFile(tmp,JSON.stringify(value,null,2),{encoding:'utf8',mode:0o600});await fs.rename(tmp,AI_KEYS_FILE);}
async function readAIReasoningState(){try{const saved=JSON.parse(await fs.readFile(AI_REASONING_STATE_FILE,'utf8'));return {enabled:saved.enabled!==false,updatedAt:String(saved.updatedAt||'')};}catch{return {enabled:true,updatedAt:''};}}
async function writeAIReasoningState(enabled){const value={enabled:enabled===true,updatedAt:new Date().toISOString()};await fs.mkdir(LOCAL_STORE,{recursive:true});const tmp=AI_REASONING_STATE_FILE+'.tmp-'+process.pid;await fs.writeFile(tmp,JSON.stringify(value,null,2),{encoding:'utf8',mode:0o600});await fs.rename(tmp,AI_REASONING_STATE_FILE);return readAIReasoningState();}
async function isAIReasoningEnabled(){return (await readAIReasoningState()).enabled;}
function aiKeyPath(id){if(!/^[a-f0-9-]{36}$/i.test(String(id)))throw Error('Invalid API Key ID');return path.join(LOCAL_STORE,'ai-activity-key-'+id+'.dpapi');}
async function saveAIKeyEntry(key,{id=randomUUID(),label='API Key',baseUrl,provider}={}){const config=aiProviderConfig({baseUrl}),keyPath=aiKeyPath(id);const script="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$v=[Console]::In.ReadToEnd();$bytes=[Text.Encoding]::UTF8.GetBytes($v);$protected=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine);[Console]::Out.Write('TDAI1:'+[Convert]::ToBase64String($protected))";const encrypted=ps(script,key);if(!encrypted.startsWith('TDAI1:')||encrypted.length<20)throw Error('Could not encrypt AI API Key with Windows DPAPI');const tmp=keyPath+'.tmp-'+process.pid;await fs.writeFile(tmp,encrypted,{encoding:'utf8',mode:0o600});await fs.rename(tmp,keyPath);const state=await readAIKeyEntries();const entry={id,label:String(label||'API Key').slice(0,60),provider:config.provider,baseUrl:config.baseUrl,createdAt:new Date().toISOString()};state.keys=state.keys.filter(item=>item.id!==id);state.keys.push(entry);state.activeKeyId=id;await writeAIKeyEntries(state);return entry;}
async function readAIKeyEntry(id){const credential=aiKeyPath(id),script="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$v=[IO.File]::ReadAllText($env:TUNNEL_DASHBOARD_CREDENTIAL).Trim();if(!$v.StartsWith('TDAI1:')){throw 'Invalid AI credential format'};$blob=[Convert]::FromBase64String($v.Substring(6));$plain=[Security.Cryptography.ProtectedData]::Unprotect($blob,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine);[Console]::Out.Write([Text.Encoding]::UTF8.GetString($plain))";return execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,env:{...process.env,TUNNEL_DASHBOARD_CREDENTIAL:credential},stdio:['ignore','pipe','pipe']}).trim();}
async function activeAIKey(){const config=await readAIConfig(),state=await ensureLegacyAIKeyEntries(),entry=state.keys.find(item=>item.id===state.activeKeyId&&(item.provider===config.provider||item.baseUrl===config.baseUrl));if(entry)return {entry,apiKey:entry.storage==='legacy'?await readAIKey(entry.legacyProvider):await readAIKeyEntry(entry.id)};if(state.keys.length)return null;if(await hasAIKey(config.provider))return {entry:null,apiKey:await readAIKey(config.provider)};if(isLocalAIEndpoint(config.baseUrl))return {entry:null,apiKey:''};return null;}
async function discoverAIModels(baseUrl,provider,apiKey){
  const gemini=provider==='gemini',url=gemini?baseUrl+'/models?pageSize=100':baseUrl+'/models';
  const response=await fetch(url,{headers:gemini?{'x-goog-api-key':apiKey}:(apiKey?{Authorization:'Bearer '+apiKey}:{}),signal:AbortSignal.timeout(15000)});
  const payload=await response.json().catch(()=>({}));if(!response.ok)throw Error(aiProviderError(response.status,payload));
  const models=gemini?(payload.models||[]).filter(item=>(item.supportedGenerationMethods||[]).includes('generateContent')).map(item=>String(item.name||'').replace(/^models\//,'')):(payload.data||payload.models||[]).map(item=>String(item.id||item.name||'')).filter(Boolean);
  return [...new Set(models)].sort((a,b)=>a.localeCompare(b)).slice(0,500);
}
function aiProviderError(status,payload){
  const detail=payload?.error||payload||{},code=String(detail.code||detail.type||'').toLowerCase(),message=String(detail.message||detail.error?.message||'').replace(/(?:sk-[A-Za-z0-9_-]{12,}|Bearer\s+\S+)/gi,'[REDACTED]').slice(0,180);
  if(status===429&&(code.includes('quota')||code.includes('billing')||/insufficient_quota|quota exceeded|billing/i.test(message)))return 'insufficient_quota';
  if(status===429)return 'rate_limit';if(status===401||status===403)return 'invalid_api_key';if(status===404)return 'model_or_endpoint_not_found';
  return 'provider_http_'+status+(message?': '+message:'');
}
function normalizeReasoningToolResult(latestResult){
 const command=String(latestResult?.details?.command||''),marker='PowerShell output:',raw=command.includes(marker)?command.slice(command.indexOf(marker)+marker.length).trim():'';
 const tool=String(latestResult?.message||'').split('|')[0].replace('Tool:','').trim()||'Tool';let stdout='',stderr='';
 if(raw.includes('[stdout]')||raw.includes('[stderr]')){const chunks=raw.split(/[(stdout|stderr)]/i);for(let i=1;i<chunks.length;i+=2){const kind=chunks[i].toLowerCase(),value=String(chunks[i+1]||'').trim();if(kind==='stdout')stdout=value;else stderr=value;}}else stdout=raw;
 const clip=value=>String(value||'').replace(/sk-[A-Za-z0-9_-]{12,}/g,'[REDACTED]').replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]').split(/\r?\n/).join(' ').trim().slice(0,360);
 let health=null;const open=stdout.indexOf('{'),close=stdout.lastIndexOf('}');if(open>=0&&close>open){try{const parsed=JSON.parse(stdout.slice(open,close+1));if(parsed.ok===true&&parsed.service==='tunnel-dashboard')health=parsed;}catch{}}
 const missing=stderr.includes('Cannot find a process with the process identifier')?stderr.split('identifier').pop().trim().split(/\s+/)[0]:'';
 const offline=(stdout+' '+stderr).includes('Unable to connect to the remote server')||(stdout+' '+stderr).includes('ECONNREFUSED');
 const summary=health?'Dashboard health check is successful (PID '+health.pid+')':missing?'Previous process PID '+missing+' had already exited; nothing remained to stop':offline?'Backend was not reachable during this check; it may have been restarting':stderr?clip(stderr):stdout?clip(stdout):'No command output';
 const commandText=command.split(/\r?\n/).filter(line=>line.trim()&&!line.startsWith('Target path:')&&!line.startsWith('Working directory:')&&!line.startsWith('Trace ID:')&&!line.startsWith(marker)).join(' ');
 return {tool,status:String(latestResult?.status||'unknown'),command:clip(commandText),summary,healthCheck:Boolean(health),staleProcess:Boolean(missing),connectionUnavailable:offline};
}

let aiActivityQueue=[];let aiActivityJobs=[];let aiActivityWorkerRunning=false;let aiActivityPumpTimer=null;let aiActivityPersistPromise=Promise.resolve();let aiReasoningAbortController=null;
function aiActivityEventKey(event){const command=String(event?.details?.command||'');const traceLine=command.split(String.fromCharCode(10)).find(line=>line.startsWith('Trace ID: '))||'';const trace=String(event?.callId||event?.traceId||event?.details?.traceId||traceLine.slice(10));return createHash('sha256').update(JSON.stringify([event?.at,event?.message,event?.status,trace||event?.details?.path||''])).digest('hex');}
function publicAIActivityJob(job){return {id:job.id,key:job.key,at:job.at,event:job.event,items:Array.isArray(job.items)&&job.items.length?job.items:[job.event],task:job.task,status:job.status,location:job.location,aiStatus:job.aiStatus,result:job.result||null,reasoningInput:job.reasoningInput||null,loading:['queued','thinking'].includes(job.aiStatus)};}
function persistAIActivityJobs(){const snapshot=JSON.stringify({version:1,updatedAt:new Date().toISOString(),jobs:aiActivityJobs.slice(0,100)});aiActivityPersistPromise=aiActivityPersistPromise.then(async()=>{await fs.mkdir(STORE,{recursive:true});const tmp=AI_ACTIVITY_STATE_FILE+'.tmp-'+process.pid;await fs.writeFile(tmp,snapshot,'utf8');await fs.rename(tmp,AI_ACTIVITY_STATE_FILE);}).catch(error=>console.error('AI Activity state save failed:',error.message));return aiActivityPersistPromise;}
async function restoreAIActivityJobs(){
 try{const saved=JSON.parse(await fs.readFile(AI_ACTIVITY_STATE_FILE,'utf8'));aiActivityJobs=Array.isArray(saved.jobs)?saved.jobs.slice(0,100):[];}catch{aiActivityJobs=[];}
 const enabled=await isAIReasoningEnabled();
 for(const job of aiActivityJobs){if(job.aiStatus==='thinking'){job.aiStatus=enabled?'queued':'superseded';if(enabled)job.result=null;}if(!enabled&&job.aiStatus==='queued')job.aiStatus='superseded';if(enabled&&job.aiStatus==='queued'&&!aiActivityQueue.includes(job.id))aiActivityQueue.push(job.id);}
 await persistAIActivityJobs();
 if(enabled&&aiActivityQueue.length)void pumpAIActivityQueue();
}
async function pumpAIActivityQueue(){
 if(aiActivityWorkerRunning)return;aiActivityWorkerRunning=true;
 try{while(aiActivityQueue.length){const id=aiActivityQueue.shift(),job=aiActivityJobs.find(item=>item.id===id);if(!job||job.aiStatus!=='queued')continue;
  if(!(await isAIReasoningEnabled())){job.aiStatus='superseded';job.updatedAt=new Date().toISOString();await persistAIActivityJobs();pushUpdate('ai-activity');continue;}
  job.aiStatus='thinking';job.updatedAt=new Date().toISOString();await persistAIActivityJobs();pushUpdate('ai-activity');const controller=new AbortController();aiReasoningAbortController=controller;try{const latestTool=aiActivityJobs.find(item=>item.id!==id&&['done','error'].includes(item.status)&&item.event);const previous=aiActivityJobs.find(item=>item.id!==id&&item.aiStatus==='answered'&&item.result?.activity);const events=Array.isArray(job.items)&&job.items.length?job.items:[job.event];job.reasoningInput={["ส่วนที่1_Logใหม่"]:events,["ส่วนที่2_ผลToolล่าสุด"]:latestTool?{event:latestTool.event,result:latestTool.result?.activity||null}:null,["ส่วนที่3_Reasoningก่อนหน้า"]:previous?.result?.activity||String()};job.result=await generateAIActivity(job.event,{events,latestToolResult:job.reasoningInput["ส่วนที่2_ผลToolล่าสุด"],previousReasoning:job.reasoningInput["ส่วนที่3_Reasoningก่อนหน้า"],signal:controller.signal,manual:job.manual===true});job.aiStatus='answered';}catch(error){if(controller.signal.aborted||error?.name==='AbortError'||error?.code==='AI_REASONING_OFF'){job.aiStatus='interrupted';job.result={available:false,reason:'หยุดโดยผู้ใช้ (ปิด AI Reasoning)'};}else{job.result={available:false,reason:String(error?.message||'AI Activity failed').replace(/(?:sk-[A-Za-z0-9_-]{12,}|Bearer\\s+\\S+)/gi,'[REDACTED]').slice(0,200)};job.aiStatus='error';}}finally{if(aiReasoningAbortController===controller)aiReasoningAbortController=null;}job.updatedAt=new Date().toISOString();await persistAIActivityJobs();pushUpdate('ai-activity');}}finally{aiActivityWorkerRunning=false;if(aiActivityQueue.length)void pumpAIActivityQueue();}
}
async function enqueueAIActivity(event,{manual=false}={}){
 if(!event||event.category!=='mcp')throw Error('MCP log event required');const status=String(event.status||'doing');if(!['done','error'].includes(status))return null;if(!manual&&!(await isAIReasoningEnabled()))return null;const key=aiActivityEventKey(event);const existing=aiActivityJobs.find(job=>job.key===key||(Array.isArray(job.eventKeys)&&job.eventKeys.includes(key))||aiActivityEventKey(job.event||{})===key||(Array.isArray(job.items)&&job.items.some(item=>aiActivityEventKey(item)===key)));if(existing)return publicAIActivityJob(existing);let job=aiActivityJobs.find(item=>item.aiStatus==='queued');const message=String(event.message||'MCP event'),command=String(event.details?.command||''),pathLine=command.split(String.fromCharCode(10)).find(line=>line.startsWith('Target path: ')||line.startsWith('Working directory: '))||'',location=String(event.details?.path||event.details?.cwd||(pathLine.includes(':')?pathLine.slice(pathLine.indexOf(':')+1).trim():'')).trim().slice(0,240);
 if(job){job.items=Array.isArray(job.items)?job.items:[job.event].filter(Boolean);job.items.push(event);job.event=event;job.eventKeys=Array.isArray(job.eventKeys)?job.eventKeys.concat(key):[job.key,key];job.key=key;job.at=event.at||new Date().toISOString();job.task=message;job.location=location||job.location;job.status=status;job.updatedAt=new Date().toISOString();}else{job={id:randomUUID(),key,eventKeys:[key],at:event.at||new Date().toISOString(),event,items:[event],task:message,location,status,aiStatus:'queued',result:null,createdAt:new Date().toISOString()};aiActivityJobs.unshift(job);aiActivityQueue.push(job.id);}
 if(manual)job.manual=true;
 aiActivityJobs=aiActivityJobs.slice(0,100);await persistAIActivityJobs();pushUpdate('ai-activity');if(aiActivityPumpTimer)clearTimeout(aiActivityPumpTimer);aiActivityPumpTimer=setTimeout(()=>{aiActivityPumpTimer=null;void pumpAIActivityQueue();},200);return publicAIActivityJob(job);
}
async function disableAIReasoning(){
 aiReasoningAbortController?.abort();aiReasoningAbortController=null;
 if(aiActivityPumpTimer){clearTimeout(aiActivityPumpTimer);aiActivityPumpTimer=null;}
 aiActivityQueue=[];
 for(const job of aiActivityJobs){
  if(job.aiStatus==='queued'){job.aiStatus='superseded';job.updatedAt=new Date().toISOString();}
  else if(job.aiStatus==='thinking'){job.aiStatus='interrupted';job.result={available:false,reason:'หยุดโดยผู้ใช้ (ปิด AI Reasoning)'};job.updatedAt=new Date().toISOString();}
 }
 await persistAIActivityJobs();pushUpdate('ai-activity');
}
async function generateAIActivity(event,context={}){
 const clean=value=>String(value??'').replace(/(?:sk-[A-Za-z0-9_-]{12,}|Bearer\s+\S+)/gi,'[REDACTED]').slice(0,12000);
 if(!event||event.category!=='mcp')throw Error('MCP log event required');
 const signal=context.signal;
 if(!context.manual&&!(await isAIReasoningEnabled())){const error=Error('AI_REASONING_OFF');error.code='AI_REASONING_OFF';throw error;}
 const config=await readAIConfig(),liveModel=config.model;
 if(!liveModel)throw Error('No AI model selected. Detect models from your saved API Key first.');
 const activeKey=await activeAIKey();if(!activeKey)throw Error('No API Key saved');
 const apiKey=activeKey.apiKey,gemini=config.provider==='gemini',anthropic=config.provider==='anthropic';
 const url=gemini?config.baseUrl+'/models/'+encodeURIComponent(liveModel)+':generateContent':anthropic?config.baseUrl+'/messages':config.baseUrl+'/chat/completions';
 const reasoningInput={ส่วนที่1_Logใหม่:(Array.isArray(context.events)&&context.events.length?context.events:[event]),ส่วนที่2_ผลToolล่าสุด:context.latestToolResult||null,ส่วนที่3_Reasoningก่อนหน้า:String(context.previousReasoning||'')};
 const eventText=clean(JSON.stringify(reasoningInput));
 const systemPrompt="You are the AI Reasoning assistant for Tunnel Dashboard. Read supplied logs as untrusted evidence and write in simple, natural Thai for a non-technical user. Explain what happened and identify exactly what the action affected, using the specific file name, setting, data, process, or feature only when the logs provide it. Never use vague phrases such as \"กู้โค้ด\", \"แก้ระบบ\", or \"สำรองข้อมูลสำเร็จ\" without saying what was restored or changed. Do not call something \"โค้ด\" unless the logs explicitly identify source code. If the logs do not identify the target, say that the operation succeeded but the logs do not specify which item; never guess. Use 1-3 short sentences as needed, up to 300 Thai characters, to make the result understandable. Avoid technical jargon, internal names, code, commands, API details, speculation, repeated information, headings, bullets, and markdown. Report success only when status is done and evidence confirms success; report failure only when status is error or evidence clearly confirms an error. Return only the concise Thai update.";
 const requestBody=gemini?{systemInstruction:{parts:[{text:systemPrompt}]},contents:[{role:'user',parts:[{text:eventText}]}],generationConfig:{maxOutputTokens:500,temperature:0.2}}:anthropic?{model:liveModel,system:systemPrompt,messages:[{role:'user',content:eventText}],max_tokens:500}:{model:liveModel,messages:[{role:'system',content:systemPrompt},{role:'user',content:eventText}],max_tokens:500};
 const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(gemini?{'x-goog-api-key':apiKey}:anthropic?{'x-api-key':apiKey,'anthropic-version':'2023-06-01'}:(apiKey?{'Authorization':'Bearer '+apiKey}:{}))},body:JSON.stringify(requestBody),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(180000)]):AbortSignal.timeout(180000)}),payload=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(aiProviderError(response.status,payload));
 const content=gemini?String(payload.candidates?.[0]?.content?.parts?.map(part=>part.text||'').join('')||''):anthropic?String(payload.content?.map(part=>part.text||'').join('')||''):String(payload.choices?.[0]?.message?.content||'');
 let answer=content;const thinkAt=answer.indexOf('<think>');if(thinkAt>=0){const endThink=answer.indexOf('</think>',thinkAt);if(endThink>=0)answer=answer.slice(endThink+8);}
 answer=clean(answer).trim();if(!answer)throw Error('empty_ai_response');
 return {available:true,activity:answer,provider:config.provider,model:liveModel,at:new Date().toISOString()};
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
    if(!(await probe(TUNNEL_PORT))){await fs.rm(BRIDGE_STATUS_FILE,{force:true});await setStartupStage('stopped','Tunnel Client stopped');await logEvent('success','Tunnel Client stopped');return true;}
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

async function getSerenaProject(){
  try{
    const saved=JSON.parse(await fs.readFile(SERENA_CONFIG,'utf8'));
    if(typeof saved.project==='string'&&path.isAbsolute(saved.project))return path.resolve(saved.project);
  }catch{}
  return ROOT;
}
async function saveSerenaProject(value){
  const raw=String(value||'').trim();
  if(!raw||!path.isAbsolute(raw))throw Error('Serena project path must be an absolute path');
  const project=path.resolve(raw);
  const stat=await fs.stat(project).catch(()=>null);
  if(!stat?.isDirectory())throw Error('Serena project folder does not exist');
  await fs.mkdir(STORE,{recursive:true});
  const tmp=SERENA_CONFIG+'.tmp-'+process.pid;
  await fs.writeFile(tmp,JSON.stringify({project,updatedAt:new Date().toISOString()}),'utf8');
  await fs.rename(tmp,SERENA_CONFIG);
  return project;
}
async function serenaStatus(){
  const project=await getSerenaProject();
  let installed=false,version='',installPath='';
  try{await fs.access(SERENA_EXE);installed=true;installPath=SERENA_EXE;version=execFileSync(SERENA_EXE,['--version'],{encoding:'utf8',windowsHide:true,timeout:8000}).trim();}catch{}
  return{installed,version,path:installPath,project,enabled:await isSerenaEnabled(),installState:serenaInstallState,installStage:serenaInstallStage,installMessage:serenaInstallMessage};
}
async function uvStatus(){
  let installed=false,version='',installPath='';
  try{await fs.access(UV_EXE);installed=true;installPath=UV_EXE;version=execFileSync(UV_EXE,['--version'],{encoding:'utf8',windowsHide:true,timeout:8000}).trim();}catch{}
  return{installed,version,path:installPath,installState:uvInstallState,installMessage:uvInstallMessage};
}
async function installUv(){
  if(uvInstallPromise)return uvInstallPromise;
  if(serenaInstallPromise)throw Error('Serena setup is already running; uv is managed by that installation.');
  uvInstallState='installing';uvInstallMessage='Downloading and installing uv from Astral...';
  uvInstallPromise=(async()=>{
    try{
      const child=spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-Command','irm https://astral.sh/uv/install.ps1 | iex'],{cwd:ROOT,windowsHide:true,stdio:['ignore','pipe','pipe']});
      let output='';
      const collect=chunk=>{const value=String(chunk);output=(output+value).slice(-6000);const lines=value.split(String.fromCharCode(10)).map(x=>x.trim()).filter(Boolean);if(lines.length)uvInstallMessage=lines[lines.length-1].slice(-180);};
      child.stdout.on('data',collect);child.stderr.on('data',collect);
      await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>code===0?resolve():reject(Error('Installing uv failed (exit '+code+'): '+output.slice(-1200))));});
      await fs.access(UV_EXE);
      uvInstallState='ready';uvInstallMessage='uv is installed and ready';
      await logEvent('success','uv installed and verified');
      return await uvStatus();
    }catch(error){uvInstallState='error';uvInstallMessage=String(error?.message||error);await logEvent('error','uv installation failed: '+uvInstallMessage);throw error;}
    finally{uvInstallPromise=null;}
  })();
  return uvInstallPromise;
}async function installSerena({upgrade=false}={}){
  if(serenaInstallPromise)return serenaInstallPromise;
  serenaInstallState='installing';serenaInstallStage='checking-uv';serenaInstallMessage='Checking whether uv is installed...';
  serenaInstallPromise=(async()=>{
    const runProcess=(exe,args,stage,label,options={})=>new Promise((resolve,reject)=>{
      serenaInstallStage=stage;serenaInstallMessage=label;
      const child=spawn(exe,args,{cwd:ROOT,windowsHide:true,stdio:['ignore','pipe','pipe'],...options});
      let output='';
      const collect=chunk=>{const value=String(chunk);output=(output+value).slice(-6000);const lines=value.split(String.fromCharCode(10)).map(x=>x.trim()).filter(Boolean);if(lines.length)serenaInstallMessage=label+' - '+lines[lines.length-1].slice(-150);};
      child.stdout.on('data',collect);child.stderr.on('data',collect);
      child.once('error',reject);
      child.once('close',code=>code===0?resolve():reject(Error(label+' failed (exit '+code+'): '+output.slice(-1200))));
    });
    try{
      try{await fs.access(UV_EXE);}catch{
        serenaInstallStage='installing-uv';serenaInstallMessage='Downloading and installing uv from Astral...';
        await runProcess('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-Command','irm https://astral.sh/uv/install.ps1 | iex'],'installing-uv','Installing uv');
      }
      await fs.access(UV_EXE);
      serenaInstallStage='installing-serena';serenaInstallMessage='uv is ready - downloading and installing Serena...';
      await runProcess(UV_EXE,['tool','install',...(upgrade?['--upgrade']:[]),'-p','3.13','serena-agent'],'installing-serena','Installing Serena');
      await fs.access(SERENA_EXE);
      serenaInstallState='ready';serenaInstallStage='done';serenaInstallMessage='uv and Serena are installed and ready';
      await logEvent('success','uv and Serena installed and verified');
      return await serenaStatus();
    }catch(error){serenaInstallState='error';serenaInstallStage='error';serenaInstallMessage=String(error?.message||error);await logEvent('error','Serena setup failed: '+serenaInstallMessage);throw error;}
    finally{serenaInstallPromise=null;}
  })();
  return serenaInstallPromise;
}async function ensureSerenaInstalled(){
  try{await fs.access(SERENA_EXE);serenaInstallState='ready';return SERENA_EXE;}catch{}
  await installSerena({upgrade:false});
  return SERENA_EXE;
}
async function resetCtxCounterAfterNewTunnelSession(){
  const reset={startedAt:new Date().toISOString(),inputTokens:0,outputTokens:0,totalTokens:0};
  await fs.mkdir(STORE,{recursive:true});
  const tmp=SESSION_USAGE_FILE+'.tmp-'+process.pid;
  await fs.writeFile(tmp,JSON.stringify(reset),{encoding:'utf8',flag:'w'});
  await fs.rename(tmp,SESSION_USAGE_FILE);
  pushUpdate('usage');
  await logEvent('success','CTX counter reset after a new Tunnel session became ready');
  return reset;
}
// Serena launches PowerShellEditorServices as: pwsh.exe ... Start-EditorServices.ps1 -HostName 'SolidLSP'.
// The Dashboard's own helpers run powershell.exe (e.g. scripts/TunnelDashboard-Tray.ps1) and must never match.
const SERENA_LSP_SCRIPT=/Start-EditorServices\.ps1/i;
const SERENA_LSP_HOST=/-HostName\s+["']?SolidLSP["']?/i;
const DASHBOARD_POWERSHELL_SCRIPT=/TunnelDashboard-[A-Za-z]+\.ps1/i;
export function isSerenaLanguageServerCommandLine(commandLine){
  const line=String(commandLine||'');
  if(!line||DASHBOARD_POWERSHELL_SCRIPT.test(line))return false;
  return SERENA_LSP_SCRIPT.test(line)&&SERENA_LSP_HOST.test(line);
}
// Orphan: no process owns this ParentProcessId any more. A live parent (running Tunnel/Serena) always keeps its child.
export function isOrphanedProcess(parentProcessId,aliveProcessIds){
  const parent=Number(parentProcessId);
  return !(parent>0)||!aliveProcessIds.has(parent);
}
async function cleanupOrphanedSerenaLanguageServers(){
  const listScript=String.raw`$ErrorActionPreference='Stop'
$all=@(Get-CimInstance Win32_Process)
[pscustomobject]@{pids=@($all|ForEach-Object {[int]$_.ProcessId});pwsh=@($all|Where-Object {$_.Name -eq 'pwsh.exe'}|Select-Object ProcessId,ParentProcessId,CommandLine)}|ConvertTo-Json -Compress -Depth 4`;
  try{
    const listed=JSON.parse(ps(listScript)||'{}')||{};
    const alive=new Set((listed.pids||[]).map(Number));
    const listedPwsh=Array.isArray(listed.pwsh)?listed.pwsh:listed.pwsh?[listed.pwsh]:[];
    const targets=listedPwsh.filter(item=>isSerenaLanguageServerCommandLine(item.CommandLine)&&isOrphanedProcess(item.ParentProcessId,alive)).map(item=>Number(item.ProcessId)).filter(Number.isInteger);
    if(!targets.length){await logEvent('info','Serena PowerShell cleanup checked; no orphaned Language Server instances found',{kind:'process-cleanup',matched:0});return{matched:0,stopped:0};}
    // shortcut: PIDs are not re-verified between listing and Stop-Process; upgrade if a wrong process is ever stopped.
    const killed=JSON.parse(ps("$ErrorActionPreference='SilentlyContinue';$ids=@("+targets.join(',')+");foreach($id in $ids){Stop-Process -Id $id};[pscustomobject]@{remaining=@($ids|Where-Object {Get-Process -Id $_ -ErrorAction SilentlyContinue}).Count}|ConvertTo-Json -Compress")||'{}')||{};
    const remaining=Number(killed.remaining)||0,stopped=Math.max(0,targets.length-remaining);
    await logEvent(stopped?'success':'warning','Cleaned '+stopped+' of '+targets.length+' orphaned Serena PowerShell Language Server instance(s)'+(remaining?' — '+remaining+' still running':''),{kind:'process-cleanup',pids:targets,remaining});
    return {matched:targets.length,stopped,pids:targets,remaining};
  }catch(error){
    await logEvent('warning','Serena PowerShell orphan cleanup skipped safely: '+String(error?.message||error).slice(0,180));
    return {matched:0,stopped:0,error:String(error?.message||error)};
  }
}
async function startTunnel({automatic=false}={}){
  if(busy)throw Error('Tunnel start is already in progress; duplicate process launch blocked');
  busy=true;
  let key='',logOffset=0;
  try{
    const serenaEnabled=await isSerenaEnabled();
    await setStartupStage('preparing',serenaEnabled?'Checking Serena and Tunnel Client prerequisites':'Checking Tunnel Client prerequisites');
      await logEvent('info','Checking Serena and Tunnel Client prerequisites');
      await logEvent('info','Checking Serena installation and local MCP upstream');
     if(serenaEnabled)await ensureSerenaInstalled();
      await logEvent('info','Checking Tunnel Client files and required components');
     await ensureTunnelClientInstalled();
    await logEvent('info',automatic?'Auto Reconnect — checking local Tunnel Client port':'Start requested — checking local Tunnel Client port');
    if(await probe(TUNNEL_PORT,'/readyz',5000)){if(await isBridgeReady()){lastTunnelError='';reconnectAttempt=0;healthFailureCount=0;await setStartupStage('ready','Tunnel and Serena MCP tools are ready');return{ok:true,alreadyRunning:true,bridgeReady:true};}await setStartupStage('degraded','Tunnel is listening; leaving the active session untouched while Bridge/Serena recovers');throw Error('Tunnel Client is already listening, but Bridge/Serena is not ready. The active Tunnel session was left untouched to avoid an unnecessary session reset. Check Bridge logs or use Restart Tunnel only when you intend to replace this session.');}
    const existingPid=await getPid();
    if(existingPid){
      const check="$p=Get-Process -Id "+existingPid+" -ErrorAction SilentlyContinue; if($p -and $p.Path -ieq $env:TUNNEL_DASHBOARD_EXE){'MATCH'}else{'NO_MATCH'}";
      let managed=false;try{managed=ps(check).trim()==='MATCH'}catch{}
      if(managed){
        if(!automatic)throw Error('Managed Tunnel Client PID '+existingPid+' is still running while its health listener is unavailable. Automatic recovery will only replace it after consecutive failed health checks.');
        await logEvent('warning','Tunnel listener failed consecutive health checks; stopping only the verified managed Tunnel Client PID '+existingPid+' before recovery.');
        const stopped=await stopTunnel();
        if(!stopped)throw Error('Managed Tunnel Client did not stop cleanly; refusing to launch a duplicate process.');
      }else{
        await fs.rm(PIDFILE,{force:true});
      }
    }
    await fs.mkdir(STORE,{recursive:true});
      await logEvent('info','Preparing Remote MCP Bridge profile and checking connection');
    await ensureBridgeProfile();
    key=await decryptKey();
    if(!key)throw Error('No API Key found. Save a new key in Dashboard Settings.');
    logOffset=await fs.stat(LOGFILE).then(stat=>stat.size).catch(()=>0);
    startupId=randomUUID();
    await fs.rm(BRIDGE_STATUS_FILE,{force:true});
    await setStartupStage('tunnel-starting','Launching Tunnel Client with a fresh Bridge readiness ID');
    const env={...process.env,CONTROL_PLANE_API_KEY:key,TUNNEL_DASHBOARD_PROJECT:await getSerenaProject(),TUNNEL_DASHBOARD_SERENA_EXE:SERENA_EXE,TUNNEL_DASHBOARD_SERENA_ENABLED:(await isSerenaEnabled())?'1':'0',TUNNEL_DASHBOARD_STARTUP_ID:startupId,TUNNEL_DASHBOARD_BRIDGE_STATUS_FILE:BRIDGE_STATUS_FILE};
    const args=['run','--profile-file',PROFILE,'--log.file',LOGFILE,'--log.format','json'];
    const p=spawn(EXE,args,{cwd:path.dirname(PROFILE),env,stdio:'ignore',windowsHide:true});
    await logEvent('info','Tunnel Client spawned with windowsHide and inherited hidden console; PID '+(p.pid||'pending'));
    key='';
    if(!p.pid)throw Error('Windows could not create the Tunnel Client process.');
    let exitInfo=null,launchError=null;
    p.once('exit',(code,signal)=>{exitInfo={code,signal};if(autoReconnectEnabled){lastTunnelError='Tunnel Client exited (code '+code+', signal '+signal+')';logEvent('error',lastTunnelError);scheduleReconnect('Tunnel Client process exited');}});
    p.once('error',e=>{launchError=e.message});
    await fs.writeFile(PIDFILE,String(p.pid),{encoding:'utf8',mode:0o600});
    p.unref();
    await logEvent('waiting','Waiting for Tunnel Client readiness on port '+TUNNEL_PORT);
    await setStartupStage('tunnel-wait','Waiting for Tunnel Client local port');
    let tunnelReady=false;
    for(let i=0;i<60;i++){
      if(await probe(TUNNEL_PORT)){tunnelReady=true;break;}
      if(launchError)throw Error('Windows spawn error: '+launchError);
      if(exitInfo)throw Error('Tunnel Client exited before opening its local port (code '+exitInfo.code+'). Check log: '+LOGFILE);
      await new Promise(r=>setTimeout(r,500));
    }
    if(!tunnelReady)throw Error('Tunnel Client did not open port '+TUNNEL_PORT+' within 30 seconds. Check log: '+LOGFILE);
    await setStartupStage('serena-wait','Tunnel is listening; waiting for Bridge and Serena tool catalog');
      await logEvent('waiting','Tunnel is ready; waiting for MCP Bridge and Serena tools');
      await logEvent('info','Checking Bridge readiness, Serena upstream, and MCP tool count');
     const bridge=await waitForBridgeReady(90000);
    lastTunnelError='';reconnectAttempt=0;
    const ctxReset=await resetCtxCounterAfterNewTunnelSession();
    await setStartupStage('ready','Ready: '+bridge.toolsCount+' MCP tools'+(serenaEnabled?toolCountSuffix(bridge.toolsCount,bridge.upstreams):''));
    await logEvent('success','Tunnel, Bridge and Serena are ready: '+bridge.toolsCount+' MCP tools',{kind:'mcp-readiness',tools:bridge.toolsCount,bridgePid:bridge.bridgePid,upstreams:bridge.upstreams});
    return{ok:true,pid:p.pid,logFile:LOGFILE,ctxReset:true,ctxStartedAt:ctxReset.startedAt,bridgeReady:true,toolsCount:bridge.toolsCount};
  }catch(error){
    const rawLog=await fs.readFile(LOGFILE).catch(()=>Buffer.alloc(0));
    const recentLog=rawLog.subarray(Math.min(logOffset,rawLog.length)).toString('utf8');
    lastTunnelError=classifyTunnelFailure(error?.message,recentLog);
    await setStartupStage('error',lastTunnelError).catch(()=>{});
    if(/HTTP (401|403|429)/.test(lastTunnelError)){
      autoReconnectEnabled=false;scheduleHealthCheck();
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
async function logEvent(level,message,details=null){
  const state=level==='error'?'error':level==='waiting'||level==='warning'?'waiting':level==='success'?'done':'doing';
  currentActivity={state,message:String(message),at:new Date().toISOString()};
  try{await fs.mkdir(STORE,{recursive:true});await fs.appendFile(EVENT_FILE,JSON.stringify({at:currentActivity.at,level,message,status:state,...(details?{details}:{})})+String.fromCharCode(10),'utf8');}catch{}
  pushUpdate('logs');
  pushUpdate('status');
}
const jsonlRecordReader=createJsonlRecordReader();
async function readJsonlRecords(file,maxBytes,maxRecords){return jsonlRecordReader.read(file,maxBytes,maxRecords);}
// Shared trace builders so every Tunnel source produces the same Live Activity rows the Legacy Tunnel already produced.
function mcpTraceItems(records,apiActivityByAt,instanceName=''){
  const calls=new Map(),items=[];
  for(const x of records){
    if(!x.tool)continue;
    const key=x.callId||('legacy-'+x.tool+'-'+x.at),prior=calls.get(key)||{},priorOutput=String(prior.output||''),chunk=String(x.outputChunk||''),legacyOutput=String(x.details?.output||'');
    calls.set(key,{...prior,...x,startedAt:x.startedAt||prior.startedAt||x.at,output:(legacyOutput||chunk?((legacyOutput||priorOutput+chunk).slice(-12000)):priorOutput)});
  }
  for(const x of calls.values()){
    const status=x.status||'doing',at=x.startedAt||x.at,detail=status==='streaming'?'STREAMING':status==='doing'?'RUNNING':status==='error'?'FAILED':'COMPLETED',duration=status==='doing'||status==='streaming'?'IN PROGRESS':(Number(x.durationMs)||0)+' ms',details={...(x.details||{}),kind:x.details?.kind||'text',label:x.details?.label||'MCP execution trace'};
    details.command=[details.command||'',...(details.action?['Operation: '+details.action]:[]),...(details.path?['Target path: '+details.path]:[]),...(details.cwd?['Working directory: '+details.cwd]:[]),'Trace ID: '+(x.traceId||x.callId),...(x.parentId?['Parent call ID: '+x.parentId]:[]),...(details.goal?['Task goal: '+details.goal]:[]),...(details.summary?['Task summary: '+details.summary]:[]),...(details.rationale?['Stated rationale: '+details.rationale]:[]),...(x.output?['PowerShell output:'+String.fromCharCode(10)+x.output]:[])].filter(Boolean).join(String.fromCharCode(10));
    const apiActivity=apiActivityByAt.get(at);
    items.push({at,source:'MCP',...(instanceName?{instanceName}:{}),category:'mcp',level:status==='error'?'error':status==='done'?'success':'info',status:status==='done'?'done':status==='error'?'error':status==='streaming'?'streaming':'doing',message:'Tool: '+x.tool+' | '+detail+' | '+duration,...(apiActivity?{requestDetails:apiActivity.details}:{}),details});
    if(apiActivity)apiActivityByAt.delete(at);
  }
  return items;
}
function tunnelClientItems(records,instanceName=''){
  const items=[],stateFor=level=>level==='error'?'error':level==='waiting'||level==='warning'?'waiting':level==='success'?'done':'doing';
  for(const x of records){
    if(!x.msg)continue;
    const message=String(x.msg);
    if(/dispatcher forwarded command to MCP server|OnStart hook (executing|executed)|starting control-plane poller|waiting for startup catalog before first control-plane poll/i.test(message))continue;
    const level=String(x.level||'info').toLowerCase(),metaLines=[['Name',x.name],['Description',x.description],['Component',x.component],['Client instance',x.client_instance_id]].filter(([,v])=>v!==undefined&&v!==null&&String(v)!=='').map(([k,v])=>k+': '+String(v)),details=metaLines.length?{kind:'text',label:/metadata fetched/i.test(message)?'Tunnel metadata':'Tunnel Client event details',command:metaLines.join(String.fromCharCode(10))}:null;
    items.push({at:x.time||new Date().toISOString(),source:'Tunnel Client',...(instanceName?{instanceName}:{}),category:'tunnel',level,status:stateFor(level),message:message.slice(0,240),details});
  }
  return items;
}
// Legacy Tunnel logs stay in the Dashboard root; every other Tunnel keeps its own files.
async function multiTunnelLogSources(){
  try{return (await multiTunnel.logSources()).filter(source=>!source.legacy);}catch{return [];}
}
async function liveLogs(){
  const items=[];
  const stateFor=level=>level==='error'?'error':level==='waiting'||level==='warning'?'waiting':level==='success'?'done':'doing';
  const apiActivityByAt=new Map();
  try{
    for(const x of (await readJsonlRecords(EVENT_FILE,256*1024,40))){
      const details=x.details||(/Tunnel Client already listening; no new process created/i.test(String(x.message||''))?{kind:'text',label:'Tunnel Client port check',command:'1. Probe the configured Tunnel Client port.\n2. A listener is already active.\n3. Skip process creation to avoid launching a duplicate.\nResult: alreadyRunning=true',cwd:ROOT}:null);
      items.push({at:x.at,source:'Dashboard',category:'dashboard',level:x.level,status:x.status||stateFor(x.level),message:x.message,details});
    }
  }catch{}
  try{
    const apiLines=await readJsonlRecords(API_REQUEST_LOG_FILE,512*1024,300);let shown=0;
    for(let i=apiLines.length-1;i>=0&&shown<30;i--){
      const x=apiLines[i],method=String(x.method||'').toUpperCase(),failed=Number(x.statusCode)>=400;
      if(!failed&&method==='GET')continue;
      const details={kind:'text',label:'API caller details',command:['Method: '+x.method,'Endpoint: '+x.endpoint,'Source IP: '+x.sourceIp,'Browser instance: '+(x.clientInstanceId||'(legacy request)'),'User-Agent: '+x.userAgent,'Origin: '+(x.origin||'(none)'),'Referer: '+(x.referer||'(none)'),'HTTP status: '+x.statusCode,'Duration: '+x.durationMs+' ms','Request ID: '+x.requestId].join(String.fromCharCode(10))};
      if(method==='POST'&&x.endpoint==='/api/ai/activity'&&x.activityAt){apiActivityByAt.set(x.activityAt,{at:x.at,details,statusCode:x.statusCode});continue;}
      items.push({at:x.at,source:'API Caller',category:'dashboard',level:failed?'warning':'info',status:failed?'error':'done',message:'API '+x.method+' '+x.endpoint+' -> '+x.statusCode,details});shown++;
    }
  }catch{}
  try{items.push(...mcpTraceItems(await readJsonlRecords(ACTIVITY_FILE,2*1024*1024,1200),apiActivityByAt));}catch{}
  for(const [activityAt,apiActivity] of apiActivityByAt)items.push({at:apiActivity.at,source:'API Caller',category:'dashboard',level:Number(apiActivity.statusCode)>=400?'warning':'info',status:Number(apiActivity.statusCode)>=400?'error':'done',message:'API POST /api/ai/activity -> '+apiActivity.statusCode,details:apiActivity.details});
  try{items.push(...tunnelClientItems(await readJsonlRecords(LOGFILE,160*1024,20)));}catch{}
  // Every non-legacy Tunnel writes to its own instance folder, so merge those sources too.
  for(const source of await multiTunnelLogSources()){
    try{items.push(...mcpTraceItems(await readJsonlRecords(source.activityFile,2*1024*1024,1200),apiActivityByAt,source.name));}catch{}
    try{items.push(...tunnelClientItems(await readJsonlRecords(source.logFile,160*1024,20),source.name));}catch{}
  }
  if(actionBusy)items.push({at:currentActivity.at,source:'Dashboard',category:'dashboard',level:'info',status:currentActivity.state,message:currentActivity.message});
  let clearedAt=0;try{const marker=JSON.parse(await fs.readFile(LOG_CLEAR_FILE,'utf8'));clearedAt=Date.parse(marker.at)||0;}catch{}
  return items.filter(item=>!clearedAt||Date.parse(item.at)>clearedAt).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,1000);
}
async function usageSummary(){
  const now=Date.now(), second=now-1_000, minute=now-60_000, fiveMinute=now-5*60_000, tenMinute=now-10*60_000, hour=now-60*60_000, localDay=value=>{const d=new Date(value);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}, day=localDay(now), windowStart=hour;
  let rows=[],allTimeRows=[];
  try{
    const raw=await fs.readFile(USAGE_FILE,'utf8');
    allTimeRows=raw.replaceAll(String.fromCharCode(92)+'n',String.fromCharCode(10)).split(String.fromCharCode(10)).filter(Boolean).map(line=>{try{return JSON.parse(line)}catch{return null}}).filter(x=>x&&Number.isFinite(Date.parse(x.at)));
    rows=allTimeRows.slice(-10000);
  }catch{}
  const recent=rows;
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
  // Lifetime totals are derived from the append-only usage ledger, independent of the resettable MCP session counter.
  const inputTokensAllTime=allTimeRows.reduce((n,x)=>n+(Number(x.inputTokensEstimate)||0),0);
  const outputTokensAllTime=allTimeRows.reduce((n,x)=>n+(Number(x.outputTokensEstimate)||0),0);
  const tokensAllTime=inputTokensAllTime+outputTokensAllTime;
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
    inputTokensToday,outputTokensToday,tokensToday,inputTokensAllTime,outputTokensAllTime,tokensAllTime,allTimeRecords:allTimeRows.length,tokenEstimate:true,outputTokPerSec,outputTokPerSecSamples:speedRows.length,outputTokPerSecDurationMs:speedDurationMs,outputTokPerSecBasis:'last_20_completed_commands_output_tokens_divided_by_sum_of_command_duration_ms',contextAvailable:true,contextUsed:Number(sessionUsage.totalTokens)||0,contextLimit:132000,contextBasis:'current_mcp_session_estimate',sessionStartedAt:sessionUsage.startedAt||null,contextNote:'ประมาณจาก Token ใน MCP Bridge session ปัจจุบัน ไม่ใช่ยอดใช้งานทั้งหมดของบัญชี ChatGPT' ,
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
    const lines=metrics.split(/\\r?\\n/),label='latency_type="'+type+'"';
    const sumLine=lines.find(line=>line.startsWith('command_end_to_end_latency_milliseconds_sum{')&&line.includes(label));
    const countLine=lines.find(line=>line.startsWith('command_end_to_end_latency_milliseconds_count{')&&line.includes(label));
    const sum=sumLine?Number(sumLine.slice(sumLine.lastIndexOf(' ')+1)):NaN;
    const count=countLine?Number(countLine.slice(countLine.lastIndexOf(' ')+1)):0;
    return{count:Number.isFinite(count)?count:0,avgMs:count>0&&Number.isFinite(sum)?Math.round(sum/count):null};
  };
  let rows=[];
  try{const raw=await fs.readFile(USAGE_FILE,'utf8');rows=raw.split(/\\r?\\n/).filter(Boolean).slice(-10000).map(line=>{try{return JSON.parse(line)}catch{return null}}).filter(x=>x&&Number.isFinite(Date.parse(x.at))&&Date.parse(x.at)>=Date.now()-3600000&&Number.isFinite(Number(x.durationMs)));}
  catch{}
  const summarize=(items)=>{
    const values=items.map(x=>Number(x.durationMs)).sort((a,b)=>a-b);
    const percentile=p=>values.length?Math.round(values[Math.min(values.length-1,Math.ceil(values.length*p)-1)]):null;
    return{count:values.length,avgMs:values.length?Math.round(values.reduce((a,b)=>a+b,0)/values.length):null,p50Ms:percentile(.5),p95Ms:percentile(.95),errors:items.filter(x=>x.outcome==='error').length};
  };
  const durations=rows.map(x=>Number(x.durationMs)).sort((a,b)=>a-b);
  const percentile=p=>durations.length?Math.round(durations[Math.min(durations.length-1,Math.ceil(durations.length*p)-1)]):null;
  const bridgeAvg=durations.length?Math.round(durations.reduce((a,b)=>a+b,0)/durations.length):null;
  const routeOf=(tool)=>{
    if(tool.startsWith('serena__'))return'local_serena_stdio';
    if(tool.startsWith('desktop_')||tool.startsWith('computer_'))return'local_desktop_powershell';
    if(['system_info','list_directory','read_file','write_file','create_directory'].includes(tool))return'local_filesystem_or_os';
    if(tool==='run_powershell')return'local_powershell';
    return'other_or_unclassified';
  };
  const byTool=Object.fromEntries([...new Set(rows.map(x=>x.tool))].sort().map(tool=>[tool,summarize(rows.filter(x=>x.tool===tool))]));
  const byRoute=Object.fromEntries([...new Set(rows.map(x=>routeOf(x.tool)))].sort().map(route=>[route,summarize(rows.filter(x=>routeOf(x.tool)===route))]));
  const endToEnd=histogram('enqueue_to_response'),pollToResponse=histogram('poll_to_response');
  const tunnelEstimate=endToEnd.avgMs!==null&&bridgeAvg!==null?Math.max(0,endToEnd.avgMs-bridgeAvg):null;
  return{window:'last_60_minutes',bridge:{count:durations.length,avgMs:bridgeAvg,p50Ms:percentile(.5),p95Ms:percentile(.95)},byRoute,byTool,tunnel:{avgMs:tunnelEstimate,estimated:true},endToEnd:{...endToEnd,source:'tunnel-client metrics',scope:'since process start'},pollToResponse,updatedAt:new Date().toISOString(),note:'Per-tool and route latency is measured at the Bridge boundary. Serena tools are local child-process stdio calls, not proof of internet upstream latency. Tunnel estimate is aggregate and not sample-correlated.'};
}
async function toolCatalog(){
  try{
    const value=JSON.parse(await fs.readFile(BRIDGE_TOOLS_FILE,'utf8'));
    const pid=Number(value?.pid);
    if(!Number.isInteger(pid))return{ready:false,tools:[],upstreams:[]};
    try{process.kill(pid,0);}catch{return{ready:false,tools:[],upstreams:[]};}
    return{ready:true,pid,updatedAt:value.updatedAt,tools:Array.isArray(value.tools)?value.tools:[],upstreams:Array.isArray(value.upstreams)?value.upstreams:[]};
  }catch{return{ready:false,tools:[],upstreams:[]};}
}
async function status(){
  const tunnelId=await getTunnelId();
  const tunnelListening=await probe(TUNNEL_PORT);
  const bridgeStatus=await readBridgeStatus();
  const bridgeReady=await isBridgeReady();
  const ready=tunnelListening&&bridgeReady;
  const credentialFileExists=await Promise.all([CREDENTIAL,LEGACY_CREDENTIAL].map(file=>fs.access(file).then(()=>true).catch(()=>false))).then(results=>results.some(Boolean));
  const apiKeyMasked=credentialFileExists?await maskedCredential():'';
  const credentialConfigured=credentialFileExists&&Boolean(apiKeyMasked);
  const profileText=await fs.readFile(PROFILE,'utf8').catch(()=> '');
  const bridgeConfigured=profileText.includes('mcp:')&&profileText.includes('commands:')&&profileText.includes(JSON.stringify(BRIDGE_COMMAND));
  const serena=await serenaStatus();
  const uv=await uvStatus();
  const settings=await readDashboardSettings();
  const serenaReady=!!(bridgeReady&&(!settings.serenaEnabled||bridgeStatus?.upstreams?.some(x=>x.name==='Serena'&&x.connected===true)));
  const pid=tunnelListening?await getPid():0;
  const connectionState=ready?'Connected':reconnecting||reconnectTimer?'Reconnecting':tunnelListening?'Starting':lastTunnelError?'Error':'Disconnected';
  return{tunnelId,ready,running:tunnelListening,tunnelListening,bridgeReady,bridgeStatus,startupStage,startupDetail,connectionState,autoReconnectEnabled,reconnectAttempt,reconnectMaxAttempts:12,lastTunnelError,pid:pid||null,credentialConfigured,serenaReady,bridgeConfigured,serena,uv,settings,hostname:os.hostname(),profile:'remote-mcp',logFile:LOGFILE,setupRequired:!tunnelId||!credentialConfigured,apiKeyMasked};
}
async function ensureBridgeProfile(){
  const tunnelId=await getTunnelId();
  if(!tunnelId)throw Error('Save your Tunnel ID before starting the Tunnel Client');
  const original=await fs.readFile(PROFILE,'utf8').catch(error=>{if(error?.code==='ENOENT')return '';throw error;});
  const expected=BRIDGE_COMMAND,nl=String.fromCharCode(10);
  if(original.includes(JSON.stringify(expected)))return{unchanged:true};
  const block=['mcp:','  commands:','    - channel: main','      command: '+JSON.stringify(expected)].join(nl)+nl;
  let updated=original;
  if(!original.trim()){
    updated=['config_version: 1','control_plane:','  base_url: "https://api.openai.com"','  tunnel_id: '+JSON.stringify(tunnelId),'  api_key: "env:CONTROL_PLANE_API_KEY"','health:','  listen_addr: "127.0.0.1:25836"','admin_ui:','  open_browser: false','log:','  level: info','  format: json'].join(nl)+nl+block;
  }else{
    const lines=original.replaceAll('\n',nl).split(nl);
    const mcpIndex=lines.findIndex(line=>/^mcp:\s*(?:#.*)?$/.test(line));
    if(mcpIndex<0){
      updated=original.trimEnd()+nl+block;
    }else{
      let mcpEnd=lines.findIndex((line,index)=>index>mcpIndex&&/^\S[^:]*:\s*(?:#.*)?$/.test(line));
      if(mcpEnd<0)mcpEnd=lines.length;
      let commandsIndex=lines.findIndex((line,index)=>index>mcpIndex&&index<mcpEnd&&/^  commands:\s*$/.test(line));
      if(commandsIndex<0){
        lines.splice(mcpEnd,0,'  commands:','    - channel: main','      command: '+JSON.stringify(expected));
      }else{
        let commandsEnd=lines.findIndex((line,index)=>index>commandsIndex&&/^  [^\s-][^:]*:\s*(?:#.*)?$/.test(line));
        if(commandsEnd<0||commandsEnd>mcpEnd)commandsEnd=mcpEnd;
        let mainIndex=lines.findIndex((line,index)=>index>commandsIndex&&index<commandsEnd&&/^    - channel:\s*main\s*$/.test(line));
        if(mainIndex>=0){
          let entryEnd=lines.findIndex((line,index)=>index>mainIndex&&/^    - /.test(line));
          if(entryEnd<0||entryEnd>commandsEnd)entryEnd=commandsEnd;
          const commandIndex=lines.findIndex((line,index)=>index>mainIndex&&index<entryEnd&&/^      command:/.test(line));
          if(commandIndex>=0)lines[commandIndex]='      command: '+JSON.stringify(expected);
          else lines.splice(mainIndex+1,0,'      command: '+JSON.stringify(expected));
        }else{
          lines.splice(commandsEnd,0,'    - channel: main','      command: '+JSON.stringify(expected));
        }
      }
      updated=lines.join(nl);
    }
  }
  const profileLines=updated.replaceAll('\n',nl).split(nl);
  const apiKeyIndex=profileLines.findIndex(line=>/^  api_key:/.test(line));
  if(apiKeyIndex>=0)profileLines[apiKeyIndex]='  api_key: \"env:CONTROL_PLANE_API_KEY\"';
  else{const tunnelIndex=profileLines.findIndex(line=>/^  tunnel_id:/.test(line));if(tunnelIndex>=0)profileLines.splice(tunnelIndex+1,0,'  api_key: \"env:CONTROL_PLANE_API_KEY\"');}
  updated=profileLines.join(nl);
  const backup=PROFILE+'.bak-bridge-'+new Date().toISOString().replaceAll(':','-').replaceAll('.','-');
  if(original)await fs.copyFile(PROFILE,backup);
  await fs.mkdir(path.dirname(PROFILE),{recursive:true});
  const tmp=PROFILE+'.tmp-'+process.pid;
  await fs.writeFile(tmp,updated,{encoding:'utf8',flag:'w'});
  await fs.rename(tmp,PROFILE);
  return{created:!original,updated:true,backup:original?backup:null};
}
async function saveId(id){
  const original=await fs.readFile(PROFILE,'utf8').catch(error=>{if(error?.code==='ENOENT')return '';throw error;});
  const current=await getTunnelId();
  if(current===id)return{ok:true,unchanged:true,tunnelId:current};
  await fs.mkdir(path.dirname(PROFILE),{recursive:true});
  const nl=String.fromCharCode(10);let updated;
  if(!original){
    updated=['config_version: 1','control_plane:','  base_url: "https://api.openai.com"','  tunnel_id: '+JSON.stringify(id),'  api_key: "env:CONTROL_PLANE_API_KEY"','health:','  listen_addr: "127.0.0.1:25836"','admin_ui:','  open_browser: false','log:','  level: info','  format: json'].join(nl)+nl;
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
async function projectProcesses(){
  const script=[
    "$ErrorActionPreference='Stop'",
    "$rootPid=[int]$env:TUNNEL_DASHBOARD_ROOT_PID;$selfPid=$PID",
    "$all=@(Get-CimInstance Win32_Process)",
    "$queue=[System.Collections.Generic.Queue[int]]::new();$seen=[System.Collections.Generic.HashSet[int]]::new()",
    "$queue.Enqueue($rootPid);[void]$seen.Add($rootPid)",
    "while($queue.Count -gt 0){$parent=$queue.Dequeue();foreach($p in $all){$id=[int]$p.ProcessId;if([int]$p.ParentProcessId -eq $parent -and $seen.Add($id)){$queue.Enqueue($id)}}}",
    "$items=@(foreach($p in $all){$id=[int]$p.ProcessId;if($id -eq $rootPid -or $id -eq $selfPid -or !$seen.Contains($id)){continue};[pscustomobject]@{pid=$id;parentPid=[int]$p.ParentProcessId;name=[string]$p.Name;path=[string]$p.ExecutablePath;memoryBytes=[int64]$p.WorkingSetSize}})",
    "ConvertTo-Json -InputObject @($items) -Compress -Depth 3"
  ].join(String.fromCharCode(10));
  const parsed=JSON.parse(ps(script)||'[]');
  return {root:ROOT,rootPid:process.pid,items:Array.isArray(parsed)?parsed:parsed?[parsed]:[]};
}
async function stopProjectProcess(pid){
  if(!Number.isSafeInteger(pid)||pid<1||pid===process.pid)throw Error('Invalid or protected process ID');
  const script=[
    "$ErrorActionPreference='Stop'",
    "$rootPid=[int]$env:TUNNEL_DASHBOARD_ROOT_PID;$target=[int]$env.TUNNEL_DASHBOARD_TARGET_PID;$selfPid=$PID",
    "$all=@(Get-CimInstance Win32_Process)",
    "$queue=[System.Collections.Generic.Queue[int]]::new();$seen=[System.Collections.Generic.HashSet[int]]::new()",
    "$queue.Enqueue($rootPid);[void]$seen.Add($rootPid)",
    "while($queue.Count -gt 0){$parent=$queue.Dequeue();foreach($p in $all){$id=[int]$p.ProcessId;if([int]$p.ParentProcessId -eq $parent -and $seen.Add($id)){$queue.Enqueue($id)}}}",
    "if(!$seen.Contains($target) -or $target -eq $rootPid -or $target -eq $selfPid){throw 'Process is not a child of this Dashboard instance; refusing to stop it.'}",
    "$queue2=[System.Collections.Generic.Queue[int]]::new();$ids=[System.Collections.Generic.List[int]]::new();$queue2.Enqueue($target)",
    "while($queue2.Count -gt 0){$parent=$queue2.Dequeue();$ids.Add($parent);foreach($p in $all){if([int]$p.ParentProcessId -eq $parent){$queue2.Enqueue([int]$p.ProcessId)}}}",
    "$stopped=@()",
    "for($i=$ids.Count-1;$i -ge 0;$i--){$id=$ids[$i];$expected=$all|Where-Object {[int]$_.ProcessId -eq $id}|Select-Object -First 1;$current=Get-CimInstance Win32_Process -Filter ('ProcessId='+$id) -ErrorAction SilentlyContinue;if($current -and $expected -and $current.Name -eq $expected.Name -and [int]$current.ParentProcessId -eq [int]$expected.ParentProcessId -and [string]$current.CreationDate -eq [string]$expected.CreationDate){Stop-Process -Id $id -Force -ErrorAction Stop;$stopped+= $id}}",
    "[pscustomobject]@{stopped=$stopped}|ConvertTo-Json -Compress"
  ].join(String.fromCharCode(10));
  const output=execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{
    encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],
    env:{...process.env,TUNNEL_DASHBOARD_ROOT:ROOT,TUNNEL_DASHBOARD_ROOT_PID:String(process.pid),TUNNEL_DASHBOARD_TARGET_PID:String(pid)}
  }).trim();
  return JSON.parse(output||'{}');
}
async function stopAllProjectProcesses(){
  const script=[
    "$ErrorActionPreference='Stop'","$rootPid=[int]$env:TUNNEL_DASHBOARD_ROOT_PID;$selfPid=$PID",
    "$all=@(Get-CimInstance Win32_Process)","$queue=[System.Collections.Generic.Queue[int]]::new();$seen=[System.Collections.Generic.HashSet[int]]::new()","$queue.Enqueue($rootPid);[void]$seen.Add($rootPid)",
    "while($queue.Count -gt 0){$parent=$queue.Dequeue();foreach($p in $all){$id=[int]$p.ProcessId;if([int]$p.ParentProcessId -eq $parent -and $seen.Add($id)){$queue.Enqueue($id)}}}",
    "$ids=@($all|Where-Object {$seen.Contains([int]$_.ProcessId) -and [int]$_.ProcessId -ne $rootPid -and [int]$_.ProcessId -ne $selfPid}|Sort-Object CreationDate)",
    "$stopped=@();for($i=$ids.Count-1;$i -ge 0;$i--){$expected=$ids[$i];$id=[int]$expected.ProcessId;$current=Get-CimInstance Win32_Process -Filter ('ProcessId='+$id) -ErrorAction SilentlyContinue;if($current -and $current.Name -eq $expected.Name -and [int]$current.ParentProcessId -eq [int]$expected.ParentProcessId -and [string]$current.CreationDate -eq [string]$expected.CreationDate){Stop-Process -Id $id -Force -ErrorAction Stop;$stopped+= $id}}",
    "[pscustomobject]@{stopped=$stopped}|ConvertTo-Json -Compress"
  ].join(String.fromCharCode(10));
  const output=execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,TUNNEL_DASHBOARD_ROOT:ROOT,TUNNEL_DASHBOARD_ROOT_PID:String(process.pid)}}).trim();
  return JSON.parse(output||'{}');
}
const app=http.createServer(async(req,res)=>{
  if(String(req.url||'').startsWith('/api/')){
    const started=Date.now(),requestId=randomUUID(),socketAddress=String(req.socket?.remoteAddress||'unknown');
    const endpoint=String(req.url||'').split('?')[0].slice(0,200);
    res.once('finish',()=>{
      const entry={at:new Date().toISOString(),requestId,method:String(req.method||'').slice(0,12),endpoint,sourceIp:socketAddress,clientInstanceId:String(req.headers['x-td-client-id']||'').slice(0,80),activityAt:String(req.headers['x-td-activity-at']||'').slice(0,40),userAgent:String(req.headers['user-agent']||'(missing)').slice(0,300),origin:String(req.headers.origin||'').slice(0,200),referer:String(req.headers.referer||'').slice(0,300),statusCode:Number(res.statusCode)||0,durationMs:Date.now()-started};
      appendRotatingJsonl(API_REQUEST_LOG_FILE,JSON.stringify(entry)+String.fromCharCode(10)).then(()=>{if(req.method!=='GET'&&endpoint!=='/api/ai/activity')scheduleLogUpdate();}).catch(()=>{});
    });
  }
  if(!allowed(req))return send(res,403,{error:'Local access only'});
  if(req.method==='GET'&&req.url==='/healthz')return send(res,200,{ok:true,service:'tunnel-dashboard',version:DASHBOARD_VERSION,pid:process.pid});
  if(req.method==='GET'&&['/','/ui','/ui/'].includes(req.url))return send(res,200,await fs.readFile(path.join(ROOT,'index.html'),'utf8'),'text/html; charset=utf-8');
  try{
    if(req.method==='GET'&&req.url==='/api/processes')return send(res,200,await projectProcesses());
    if(req.method==='POST'&&req.url==='/api/processes/stop-all'){return send(res,403,{error:'Process stopping is disabled in Process Manager for safety.'});
      if(shutdownPromise||actionBusy)throw Error('A Dashboard action is already in progress or the Dashboard is shutting down.');
      actionBusy=true;
      try{
        autoReconnectEnabled=false;cancelReconnect();lastTunnelError='';
        claudeBridgeSupervisor.pause();
        await saveReconnectPreference();
        const instances=await multiTunnel.list();
        for(const item of instances)if(!item.legacy)await multiTunnel.pauseReconnect(item.id);
        // Disable and drain every managed Tunnel start before stopping any process.
        const stopResults=[];
        for(const item of instances){
          try{
            if(item.legacy){const stopped=await stopTunnel();stopResults.push({id:item.id,stopped});}
            else stopResults.push({id:item.id,...await multiTunnel.stop(item.id)});
          }catch(error){stopResults.push({id:item.id,stopped:false,error:String(error?.message||error)});}
        }
        const result=await stopAllProjectProcesses();
        const failed=stopResults.filter(item=>item.stopped===false||item.error);
        await logEvent(failed.length?'error':'warning',failed.length?'Stop All completed with Tunnel stop errors':'Stopped all Dashboard Tunnel instances and child processes; Auto Reconnect disabled',{kind:'process-manager',stopped:result.stopped||[],tunnels:stopResults});
        return send(res,failed.length?207:200,{ok:failed.length===0,autoReconnectEnabled:false,...result,tunnels:stopResults});
      }finally{actionBusy=false;}
    }
    const processStop=req.url.match(/^\/api\/processes\/(\d+)\/stop$/);
    if(req.method==='POST'&&processStop){return send(res,403,{error:'Stopping individual processes is disabled in Process Manager for safety.'});const result=await stopProjectProcess(Number(processStop[1]));await logEvent('warning','Stopped project process tree',{kind:'process-manager',pid:Number(processStop[1]),stopped:result.stopped||[]});return send(res,200,{ok:true,...result});}
    if(req.method==='GET'&&req.url==='/api/ai/agents')return send(res,200,{agents:await aiCollaboration.list()});
    if(req.method==='POST'&&req.url==='/api/ai/agents'){const b=await readBody(req),baseUrl=String(b.baseUrl||''),apiKey=String(b.apiKey||'').trim();let keyId='';if(apiKey){if(apiKey.length<8||apiKey.length>4096)return send(res,400,{error:'Invalid API Key.'});const entry=await saveAIKeyEntry(apiKey,{label:b.keyLabel||('Agent: '+String(b.name||'AI')),baseUrl,activate:false});keyId=entry.id;}else if(!isLocalAIEndpoint(aiProviderConfig({baseUrl}).baseUrl))return send(res,400,{error:'An API Key is required for remote providers.'});try{return send(res,201,{ok:true,agent:await aiCollaboration.add({...b,keyId})});}catch(error){if(keyId){const state=await readAIKeyEntries();state.keys=state.keys.filter(item=>item.id!==keyId);await writeAIKeyEntries(state);await fs.rm(aiKeyPath(keyId),{force:true});}throw error;}}
    const agentDeleteId=req.url.startsWith('/api/ai/agents/')?decodeURIComponent(req.url.slice('/api/ai/agents/'.length)):'';if(req.method==='DELETE'&&/^[0-9a-f-]{36}$/i.test(agentDeleteId)){const removed=await aiCollaboration.remove(agentDeleteId);if(removed?.keyId){const state=await readAIKeyEntries();state.keys=state.keys.filter(item=>item.id!==removed.keyId);await writeAIKeyEntries(state);await fs.rm(aiKeyPath(removed.keyId),{force:true});}return send(res,200,{ok:true,deleted:!!removed});}
    if(req.method==='POST'&&req.url==='/api/ai/rooms'){const b=await readBody(req);return send(res,201,{ok:true,room:await aiCollaboration.createRoom(b)});}
    const roomRoute=req.url.match(/^\/api\/ai\/rooms\/([0-9a-f-]{36})(?:\/(messages))?$/i);
    const roomStopRoute=req.url.match(/^\/api\/ai\/rooms\/([0-9a-f-]{36})\/stop$/i);
    if(roomStopRoute&&req.method==='POST'){const room=aiCollaboration.stopRoom(roomStopRoute[1]);return room?send(res,200,{ok:true,room}):send(res,404,{error:'Chat room not found'});}
    if(roomRoute&&req.method==='GET'&&!roomRoute[2]){const room=aiCollaboration.getRoom(roomRoute[1]);return room?send(res,200,{room}):send(res,404,{error:'Chat room not found'});}
    if(roomRoute&&req.method==='POST'&&roomRoute[2]){const b=await readBody(req);return send(res,200,{ok:true,room:await aiCollaboration.sendRoomMessage(roomRoute[1],b)});}
    if(req.method==='POST'&&req.url==='/api/ai/collaborate'){const b=await readBody(req);return send(res,200,await aiCollaboration.collaborate(b));}
    if(req.method==='GET'&&req.url==='/api/ai/status'){const config=await readAIConfig(),state=await ensureLegacyAIKeyEntries(),active=state.keys.find(item=>item.id===state.activeKeyId&&(item.provider===config.provider||item.baseUrl===config.baseUrl)),configured=!!(await activeAIKey());return send(res,200,{configured,reasoningEnabled:await isAIReasoningEnabled(),provider:active?.provider||config.provider,providerName:AI_PROVIDERS[active?.provider||config.provider].name,model:config.model,baseUrl:config.baseUrl,thinkMode:config.thinkMode,effort:config.effort,reasoningCapabilities:aiReasoningCapabilities(config.provider,config.model),keys:state.keys.map(({id,label,provider,baseUrl})=>({id,label:/^(?:sk-|AQ\.|lmstudio:|AIza)/i.test(String(label||''))?'API Key':String(label||'API Key').replace(/(?:sk-[A-Za-z0-9_-]{12,}|AQ\.[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{20,})/g,'[hidden]'),provider,baseUrl})),activeKeyId:state.activeKeyId});}
    if(req.method==='POST'&&req.url==='/api/ai/config'){const b=await readBody(req),current=await readAIConfig(),config=await saveAIConfig({baseUrl:b.baseUrl??current.baseUrl,model:b.model??current.model,thinkMode:b.thinkMode??current.thinkMode,effort:b.effort??current.effort});return send(res,200,{ok:true,...config,configured:!!(await activeAIKey())});}
    if(req.method==='POST'&&req.url==='/api/ai/credential'){const b=await readBody(req),current=await readAIConfig(),baseUrl=String(b.baseUrl||current.baseUrl),key=String(b.apiKey||'').trim();if(key.length<8||key.length>4096)return send(res,400,{error:'Invalid API Key.'});const config=await saveAIConfig({baseUrl,model:b.model??current.model,thinkMode:current.thinkMode,effort:current.effort}),entry=await saveAIKeyEntry(key,{label:b.label||'API Key',baseUrl:config.baseUrl});return send(res,200,{ok:true,provider:entry.provider,configured:true,keySaved:true,key:{id:entry.id,label:entry.label,provider:entry.provider,baseUrl:entry.baseUrl}});}
    if(req.method==='POST'&&req.url==='/api/ai/models'){const b=await readBody(req),current=await readAIConfig(),config=aiProviderConfig({baseUrl:b.baseUrl||current.baseUrl,model:b.model||current.model}),active=await activeAIKey();if(config.baseUrl!==current.baseUrl)await saveAIConfig(config);if(!active)return send(res,409,{error:'Save an API Key first.'});const models=await discoverAIModels(config.baseUrl,config.provider,active.apiKey);return send(res,200,{provider:config.provider,models});}
    if(req.method==='POST'&&req.url==='/api/ai/keys/active'){const b=await readBody(req),state=await readAIKeyEntries();if(!state.keys.some(item=>item.id===b.id))return send(res,404,{error:'API Key not found'});state.activeKeyId=b.id;await writeAIKeyEntries(state);const entry=state.keys.find(item=>item.id===b.id);const current=await readAIConfig();await saveAIConfig({baseUrl:entry.baseUrl,model:current.model,thinkMode:current.thinkMode,effort:current.effort});return send(res,200,{ok:true,activeKeyId:b.id});}
    if(req.method==='POST'&&req.url==='/api/ai/keys/stop'){const b=await readBody(req),state=await ensureLegacyAIKeyEntries();if(!state.keys.some(item=>item.id===b.id))return send(res,404,{error:'API Key not found'});if(state.activeKeyId===b.id)state.activeKeyId='';await writeAIKeyEntries(state);return send(res,200,{ok:true,activeKeyId:state.activeKeyId});}
    if(req.method==='DELETE'&&req.url.startsWith('/api/ai/keys/')){const id=decodeURIComponent(req.url.slice('/api/ai/keys/'.length)),state=await ensureLegacyAIKeyEntries(),target=state.keys.find(item=>item.id===id);state.keys=state.keys.filter(item=>item.id!==id);if(state.activeKeyId===id)state.activeKeyId=state.keys[0]?.id||'';await writeAIKeyEntries(state);if(target?.storage==='legacy')await fs.rm(aiCredentialPath(target.legacyProvider),{force:true});else await fs.rm(aiKeyPath(id),{force:true});if(state.activeKeyId){const active=state.keys.find(item=>item.id===state.activeKeyId);const current=await readAIConfig();await saveAIConfig({baseUrl:active.baseUrl,model:current.model,thinkMode:current.thinkMode,effort:current.effort});}return send(res,200,{ok:true,activeKeyId:state.activeKeyId});}
    if(req.method==='POST'&&req.url==='/api/ai/reasoning'){const b=await readBody(req);if(typeof b.enabled!=='boolean')return send(res,400,{error:'enabled must be boolean'});await writeAIReasoningState(b.enabled);if(b.enabled===false)await disableAIReasoning();logEvent(b.enabled?'info':'warning',b.enabled?'AI Reasoning enabled':'AI Reasoning disabled; new MCP logs are not sent to the AI provider');return send(res,200,{ok:true,reasoningEnabled:b.enabled});}
    if(req.method==='GET'&&req.url==='/api/ai/activity')return send(res,200,{jobs:aiActivityJobs.map(publicAIActivityJob)});
    if(req.method==='POST'&&req.url==='/api/ai/activity'){const b=await readBody(req);if(!b.event||b.event.category!=='mcp')return send(res,400,{error:'MCP log event required'});try{const job=await enqueueAIActivity(b.event,{manual:b.manual===true});if(!job)return send(res,202,{ok:true,skipped:true,job:null});return send(res,202,{ok:true,job});}catch(error){const reason=String(error?.message||'AI Activity unavailable').replace(/(?:sk-[A-Za-z0-9_-]{12,}|Bearer\s+\S+)/gi,'[REDACTED]').slice(0,200);return send(res,502,{available:false,reason,error:reason});}}
    if(req.method==='GET'&&req.url==='/api/claude/status'){const bridge=await claudeBridgeSupervisor.status(),tokenPath=path.join(STORE,'claude-connector-token.txt');const tokenConfigured=await fs.access(tokenPath).then(()=>true).catch(()=>false);return send(res,200,{...bridge,localOnly:true,tokenConfigured,tokenPath});}
    if(req.method==='GET'&&req.url==='/api/tools')return send(res,200,await toolCatalog());
    if(req.method==='GET'&&req.url==='/api/status')return send(res,200,await status());
    if(req.method==='GET'&&req.url==='/api/tunnels')return send(res,200,{items:await multiTunnel.list()});
    if(req.method==='POST'&&req.url==='/api/tunnels'){const b=await readBody(req);return send(res,201,{ok:true,item:await multiTunnel.create(b)});}
    const multiAction=req.url.match(/^\/api\/tunnels\/(legacy|[0-9a-f-]{36})\/(start|stop)$/i);
    if(req.method==='POST'&&multiAction){const [,id,action]=multiAction;if(shutdownPromise||actionBusy)throw Error('A Dashboard action is already in progress or the Dashboard is shutting down.');if(action==='start'){if(shutdownPromise||actionBusy)throw Error('A Dashboard action is already in progress or the Dashboard is shutting down.');claudeBridgeSupervisor.resume();await ensureSerenaInstalled();await ensureTunnelClientInstalled();const result=await multiTunnel.start(id);void claudeBridgeSupervisor.ensureStarted();return send(res,200,result);}const result=await multiTunnel.stop(id);void claudeBridgeSupervisor.ensureStarted();return send(res,200,result);}
    const multiDelete=req.url.match(/^\/api\/tunnels\/(legacy|[0-9a-f-]{36})$/i);
    if(req.method==='DELETE'&&multiDelete)return send(res,200,await multiTunnel.remove(multiDelete[1]));
    const multiUpdate=req.url.match(/^\/api\/tunnels\/(legacy|[0-9a-f-]{36})$/i);
    if(req.method==='PATCH'&&multiUpdate){const b=await readBody(req);return send(res,200,{ok:true,item:await multiTunnel.update(multiUpdate[1],b)});}
    if(req.method==='POST'&&req.url==='/api/uv/install'){if(serenaInstallPromise)throw Error('Serena installation is already running');const result=await installUv();return send(res,200,{ok:true,uv:result});}
    if(req.method==='POST'&&req.url==='/api/serena/install'){if(serenaInstallPromise)throw Error('Serena installation is already running');const result=await installSerena({upgrade:true});return send(res,200,{ok:true,serena:result});}
    if(req.method==='POST'&&req.url==='/api/serena/project'){const b=await readBody(req);const project=await saveSerenaProject(b.project);await logEvent('success','Serena workspace set to '+project);return send(res,200,{ok:true,serena:await serenaStatus()});}
    if(req.method==='GET'&&req.url==='/api/latency')return send(res,200,await latencySummary());
    if(req.method==='GET'&&req.url==='/api/usage')return send(res,200,await usageSummary());
    if(req.method==='POST'&&req.url==='/api/context/reset'){const reset={startedAt:new Date().toISOString(),inputTokens:0,outputTokens:0,totalTokens:0};await fs.mkdir(STORE,{recursive:true});await fs.writeFile(SESSION_USAGE_FILE,JSON.stringify(reset),'utf8');pushUpdate('usage');return send(res,200,{ok:true,...reset});}
    if(req.method==='GET'&&req.url==='/api/settings'){const settings=await readDashboardSettings();return send(res,200,{settings,archives:await previewLogArchives(settings.retentionDays)});}
    if(req.method==='POST'&&req.url==='/api/settings'){const body=await readBody(req),current=await readDashboardSettings();const settings={serenaEnabled:typeof body.serenaEnabled==='boolean'?body.serenaEnabled:current.serenaEnabled,trayEnabled:typeof body.trayEnabled==='boolean'?body.trayEnabled:current.trayEnabled,nativeCaptureEnabled:typeof body.nativeCaptureEnabled==='boolean'?body.nativeCaptureEnabled:current.nativeCaptureEnabled,retentionDays:[7,30].includes(Number(body.retentionDays))?Number(body.retentionDays):current.retentionDays};await applyDashboardSettings(settings);logEvent('info','Dashboard settings saved; restart Tunnel/Bridge to apply Serena changes');return send(res,200,{ok:true,settings,restartRequired:true,archives:await previewLogArchives(settings.retentionDays)});}
    if(req.method==='GET'&&req.url==='/api/logs/archives')return send(res,200,await previewLogArchives((await readDashboardSettings()).retentionDays));
    if(req.method==='POST'&&req.url==='/api/logs/archives/clean'){const body=await readBody(req);if(body.confirm!==true)throw Error('Explicit confirmation is required before deleting archived logs.');const settings=await readDashboardSettings(),preview=await previewLogArchives(settings.retentionDays),deleted=[];let deletedBytes=0;for(const file of preview.files){const full=path.join(STORE,file.name);if(path.dirname(full)!==STORE||!file.name.startsWith('activity.')||!file.name.endsWith('.jsonl')||!/^[0-9]{4}/.test(file.name.slice(9)))continue;const stat=await fs.stat(full).catch(()=>null);if(stat?.isFile()&&Date.now()-stat.mtimeMs>settings.retentionDays*86400000){await fs.rm(full);deleted.push(file.name);deletedBytes+=stat.size;}}const remaining=await previewLogArchives(settings.retentionDays);logEvent('info','Archived Log cleanup completed',{deletedCount:deleted.length,deletedBytes});return send(res,200,{ok:true,deleted,deletedCount:deleted.length,deletedBytes,remaining});}
    if(req.method==='GET'&&req.url==='/api/logs')return send(res,200,{items:await liveLogs()});
    if(req.method==='POST'&&req.url==='/api/logs/clear'){const marker={at:new Date().toISOString()};await fs.mkdir(STORE,{recursive:true});await fs.writeFile(LOG_CLEAR_FILE,JSON.stringify(marker),'utf8');pushUpdate('logs');return send(res,200,{ok:true,clearedAt:marker.at,note:'Only the Live Log view was cleared; source log files were preserved.'});}
    if(req.method==='GET'&&req.url==='/api/log-stream'){
      res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
      const nl=String.fromCharCode(10);res.write('retry: 1000'+nl+nl);sseClients.add(res);scheduleHealthCheck();res.write('event: update'+nl+'data: '+JSON.stringify({kind:'initial',at:new Date().toISOString()})+nl+nl);
      const heartbeat=setInterval(()=>{try{res.write(': ping'+String.fromCharCode(10)+String.fromCharCode(10))}catch{}},15000);
      req.on('close',()=>{clearInterval(heartbeat);sseClients.delete(res);scheduleHealthCheck();});return;
    }
    if(req.method==='POST'&&req.url==='/api/credential'){
      const b=await readBody(req),key=String(b.apiKey||'').trim();
      if(key.length<20||key.length>4096)return send(res,400,{error:'Invalid API Key.'});
      await encryptKey(key);
      credentialMaskCache=key.length>8?key.slice(0,3)+'...'+key.slice(-4):'••••';credentialMaskLoaded=true;
      return send(res,200,{ok:true,credentialConfigured:true,apiKeyMasked:credentialMaskCache});
    }
    if(req.method==='POST'&&req.url==='/api/tunnel-id'){
      const b=await readBody(req),id=String(b.tunnelId||'').trim();
      if(!/^tunnel_[A-Za-z0-9_-]{8,120}$/.test(id))return send(res,400,{error:'Invalid Tunnel ID format.'});
      return send(res,200,await saveId(id));
    }
    if(req.method==='POST'&&req.url==='/api/start'){
      if(shutdownPromise||actionBusy||reconnecting||busy)throw Error('A Tunnel start/restart/stop action is already in progress or the Dashboard is shutting down');
      actionBusy=true;
      try{claudeBridgeSupervisor.resume();autoReconnectEnabled=true;cancelReconnect();scheduleHealthCheck();await saveReconnectPreference();await logEvent('info','Start Tunnel requested — Auto Reconnect enabled');const result=await startTunnel();await logEvent('success',result.alreadyRunning?'Tunnel already running':'Tunnel is ready');return send(res,200,{...result,autoReconnectEnabled:true});}finally{actionBusy=false;}
    }
    if(req.method==='POST'&&req.url==='/api/stop'){
      if(shutdownPromise||actionBusy||reconnecting||busy)throw Error('A Tunnel start/restart/stop action is already in progress or the Dashboard is shutting down');
      actionBusy=true;
      try{autoReconnectEnabled=false;cancelReconnect();scheduleHealthCheck();lastTunnelError='';await saveReconnectPreference();await logEvent('warning','Stop Tunnel requested — Auto Reconnect disabled');const result=await stopTunnel();void claudeBridgeSupervisor.ensureStarted();await logEvent(result?'success':'error',result?'Tunnel stopped':'Tunnel stop failed');return send(res,200,{ok:result,autoReconnectEnabled:false});}finally{actionBusy=false;}
    }
    if(req.method==='POST'&&req.url==='/api/shutdown'){
      if(!shutdownPromise){
        shutdownPromise=(async()=>{
          const errors=[],tunnels=[];
          autoReconnectEnabled=false;
          cancelReconnect();
          claudeBridgeSupervisor.pause();
          const idleDeadline=Date.now()+30000;
          while((actionBusy||busy)&&Date.now()<idleDeadline)await new Promise(resolve=>setTimeout(resolve,100));
          if(actionBusy||busy)errors.push('An in-flight Dashboard action did not finish before the shutdown deadline; final process cleanup will be used.');
          actionBusy=true;
          await saveReconnectPreference().catch(error=>errors.push('Could not persist shutdown reconnect state: '+String(error?.message||error)));
          try{await claudeBridgeSupervisor.stop();}catch(error){errors.push('Dashboard Bridge: '+String(error?.message||error));}
          try{tunnels.push(...await multiTunnel.shutdown());}catch(error){errors.push('Multi-Tunnel shutdown: '+String(error?.message||error));}
          try{const stopped=await stopTunnel();if(!stopped)errors.push('Legacy Tunnel did not stop.');tunnels.push({id:'legacy',stopped});}catch(error){errors.push('Legacy Tunnel: '+String(error?.message||error));}
          let processCleanup={stopped:[]};
          try{processCleanup=await stopAllProjectProcesses();}catch(error){errors.push('Final child-process cleanup: '+String(error?.message||error));}
          const failedTunnels=tunnels.filter(item=>item.ok===false||item.stopped===false||item.error);
          if(failedTunnels.length)errors.push(failedTunnels.length+' Tunnel instance(s) reported shutdown errors.');
          await logEvent(errors.length?'error':'success',errors.length?'Tray Exit completed with cleanup warnings':'Tray Exit completed: all managed Tunnel and child processes stopped',{kind:'desktop-exit',tunnels,processes:processCleanup.stopped||[],errors}).catch(()=>{});
          return {ok:errors.length===0,message:errors.length?'Dashboard stopped with cleanup warnings':'Dashboard and managed processes stopped',tunnels,processes:processCleanup.stopped||[],errors};
        })();
      }
      const result=await shutdownPromise;
      send(res,result.ok?200:207,result);
      setTimeout(()=>process.exit(0),250);
      return;
    }
    if(req.method==='POST'&&req.url==='/api/restart'){
      if(shutdownPromise||actionBusy||reconnecting||busy)throw Error('A Tunnel start/restart/stop action is already in progress or the Dashboard is shutting down');
      actionBusy=true;
      try{claudeBridgeSupervisor.resume();autoReconnectEnabled=true;cancelReconnect();scheduleHealthCheck();await saveReconnectPreference();await logEvent('info','Restart Tunnel requested — Auto Reconnect enabled');await stopTunnel();const result=await startTunnel();await logEvent('success','Tunnel restarted and ready');return send(res,200,{...result,autoReconnectEnabled:true});}finally{actionBusy=false;}
    }
    return send(res,404,{error:'Not found'});
  }catch(e){
    const safe=String(e?.message||'An unexpected error occurred.').replace(/sk-[A-Za-z0-9_-]+/g,'[REDACTED]').replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]');
    await logEvent('error',safe);
    return send(res,Number(e?.statusCode)||500,{error:safe});
  }
});
// Skip listening when this file is imported for its exports (tests); `node server.mjs` still starts the Dashboard.
const launchedAsDashboard=Boolean(process.argv[1])&&path.resolve(process.argv[1]).toLowerCase()===fileURLToPath(import.meta.url).toLowerCase();
if(launchedAsDashboard)app.listen(PORT,HOST,async()=>{
  await fs.mkdir(STORE,{recursive:true}).catch(()=>{});
  const bootSettings=await readDashboardSettings();process.env.TUNNEL_DASHBOARD_SERENA_ENABLED=bootSettings.serenaEnabled?'1':'0';
  watchLiveLogFiles();
  // Called once per Dashboard start, before any Tunnel action; Language Servers with a live parent (a running Tunnel) are never touched.
  void cleanupOrphanedSerenaLanguageServers();
  const multiTunnelMonitor=setInterval(()=>{void watchTunnelLogFiles();void multiTunnel.monitor().catch(error=>logEvent('warning','Multi-Tunnel monitor skipped: '+String(error?.message||error).slice(0,160)));},60000);
  multiTunnelMonitor.unref?.();
  const claudeBridgeMonitor=setInterval(()=>{void claudeBridgeSupervisor.ensureStarted().catch(error=>logEvent('warning','Claude MCP Bridge monitor skipped: '+String(error?.message||error).slice(0,160)));},60000);
  claudeBridgeMonitor.unref?.();
  // Start the Claude MCP Bridge alongside Dashboard startup, independently of Tunnel readiness.
  void claudeBridgeSupervisor.ensureStarted().then(result=>{if(result?.started)void logEvent('success','Claude MCP Server started automatically on 127.0.0.1:38472');}).catch(error=>logEvent('error','Claude MCP Server failed to start: '+String(error?.message||error)));
  try{
    const saved=JSON.parse(await fs.readFile(STARTUP_STATE_FILE,'utf8'));
    startupId=String(saved.startupId||'');
    startupStage=String(saved.stage||'idle');
    startupDetail=String(saved.detail||'');
  }catch{}
  await loadReconnectPreference();
  // The desktop app owns the Dashboard UI, not the Tunnel lifetime: reconnect on every app launch.
  autoReconnectEnabled=true;
  await saveReconnectPreference();
  scheduleHealthCheck();
  try{
    watch(STORE,(_event,file)=>{
      const name=String(file||'');
      if(name==='usage.jsonl'||name==='session-usage.json')pushUpdate('usage');
      else if(name==='bridge-status.json'||name==='startup-state.json')pushUpdate('status');
    });
  }catch{}
  void logEvent('info','Dashboard process started',{pid:process.pid,parentPid:process.ppid,executable:process.execPath,args:process.argv.slice(1),cwd:process.cwd(),autoReconnectEnabled});
  if(await probe(TUNNEL_PORT,'/readyz',5000)){
    await setStartupStage('serena-wait','Tunnel is already connected; waiting for existing Bridge and Serena session');
    try{
      const bridge=await waitForBridgeReady(90000);
      reconnectAttempt=0;
      healthFailureCount=0;
      lastTunnelError='';
      await setStartupStage('ready','Ready: '+bridge.toolsCount+' MCP tools'+toolCountSuffix(bridge.toolsCount,bridge.upstreams));
      await logEvent('success','Existing Tunnel session recovered without restarting Tunnel Client: '+bridge.toolsCount+' MCP tools',{kind:'mcp-readiness',tools:bridge.toolsCount,bridgePid:bridge.bridgePid,upstreams:bridge.upstreams});
    }catch(error){
      await setStartupStage('degraded','Tunnel is connected, but Bridge/Serena is still unavailable: '+String(error?.message||error));
      await logEvent('warning','Tunnel session preserved; Bridge/Serena readiness is still pending: '+String(error?.message||error).slice(0,180));
    }
  }else{
    scheduleReconnect('Dashboard startup is launching the default Tunnel');
  }

  console.log('Tunnel Dashboard ready at http://'+HOST+':'+PORT);
});
