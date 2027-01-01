import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import {randomUUID} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';

const ID_PATTERN=/^tunnel_[A-Za-z0-9_-]{8,120}$/;
const FORBIDDEN_NAME_CHARS=new Set(['<','>',':','"','/','\\','|','?','*']);
const FIRST_PORT=25837,LAST_PORT=25936;

export function isAuthOrRateLimitFailure(value){return /\bHTTP(?:\/\d(?:\.\d)?)?\s+(?:401|403|429)\b|\bstatus[_ ]code\s*[:=]?\s*(?:401|403|429)\b|"(?:status_code|statusCode)"\s*:\s*(?:401|403|429)\b|\b(?:401 Unauthorized|403 Forbidden|429 Too Many Requests)\b/i.test(String(value||''));}
export function validTunnelId(value){return ID_PATTERN.test(String(value||'').trim());}
export function validTunnelName(value){const name=String(value||'').trim();return name.length>0&&name.length<=48&&![...name].some(char=>char.charCodeAt(0)<32||FORBIDDEN_NAME_CHARS.has(char));}
export async function allocateTunnelPort(used,available=portAvailable){
  for(let port=FIRST_PORT;port<=LAST_PORT;port++)if(!used.has(port)&&await available(port))return port;
  throw Error('No free Tunnel health port remains in 25837-25936.');
}
async function portAvailable(port){
  const server=net.createServer();let listening=false;
  try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});listening=true;return true;}
  catch{return false;}
  finally{if(listening)await new Promise(resolve=>server.close(()=>resolve()));}
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const parseTunnelId=text=>{
  const line=String(text||'').split(/\r?\n/).find(value=>value.trimStart().startsWith('tunnel_id:'));
  return line?line.slice(line.indexOf(':')+1).trim().replaceAll('"','').replaceAll("'",""):'';
};

export const MCP_WAITING_TIMEOUT_MS = 60000;
export const MCP_WAITING_WARNING = 'MCP Bridge ไม่ตอบสนอง · ตรวจสอบ log';
// Exported so tests/mcp-status.test.mjs can check the three card states without a live Bridge.
export function evaluateTunnelStatus({ running = false, ready = false, toolsCount = 0, waitingSince = 0, now = Date.now(), timeoutMs = MCP_WAITING_TIMEOUT_MS } = {}) {
  if (running && ready && Number(toolsCount) > 0) return { state: 'ready', text: 'พร้อมใช้งาน', waitingSince: 0 };
  if (!running) return { state: 'disconnected', text: 'ไม่ได้เชื่อมต่อ', waitingSince: 0 };
  const since = Number(waitingSince) > 0 ? Number(waitingSince) : now;
  if (now - since >= timeoutMs) return { state: 'warning', text: MCP_WAITING_WARNING, waitingSince: since };
  return { state: 'waiting', text: 'Tunnel ทำงานอยู่ · รอ MCP tools', waitingSince: since };
}
export function createTunnelManager(options){
  const {store,localStore,legacyProfile,legacyCredential,tunnelExe,bridgeCommand,project,serenaExe}=options;
  const registryFile=path.join(store,'multi-tunnel','registry.json');
  const locks=new Map(),startLocks=new Map(),healthFailures=new Map(),reconnectLocks=new Set(),reconnectState=new Map();
  let shuttingDown=false;
  const mcpWaitingSince=new Map();
  let registryQueue=Promise.resolve(),registryInitPromise=null;

  const instanceDir=id=>path.join(store,'tunnels',id);
  const localInstanceDir=id=>path.join(localStore,'tunnels',id);
  const profileFile=id=>id==='legacy'?legacyProfile:path.join(instanceDir(id),'profile.yaml');
  const pidFile=id=>id==='legacy'?path.join(store,'tunnel-client.pid'):path.join(instanceDir(id),'tunnel-client.pid');
  const logFile=id=>id==='legacy'?path.join(store,'tunnel-client.log'):path.join(instanceDir(id),'tunnel-client.log');
  const bridgeStatusFile=id=>id==='legacy'?path.join(store,'bridge-status.json'):path.join(instanceDir(id),'bridge-status.json');
  const usageDir=id=>id==='legacy'?store:instanceDir(id);
  const sessionUsageFile=id=>path.join(usageDir(id),'session-usage.json');
  const credentialFile=id=>id==='legacy'?legacyCredential:path.join(localInstanceDir(id),'credential.dpapi');

  async function withRegistryLock(task){
    const previous=registryQueue;
    let release;registryQueue=new Promise(resolve=>{release=resolve;});
    await previous;
    try{return await task();}finally{release();}
  }
  async function saveRegistry(registry){
    await fs.mkdir(path.dirname(registryFile),{recursive:true});
    const temp=registryFile+'.tmp-'+process.pid;
    await fs.writeFile(temp,JSON.stringify(registry,null,2),'utf8');
    await fs.rename(temp,registryFile);
  }
  async function readRegistry(){
    try{
      const value=JSON.parse(await fs.readFile(registryFile,'utf8'));
      if(value.version!==1||!Array.isArray(value.instances))throw Error('Invalid Multi-Tunnel registry.');
      return value;
    }catch(error){
      if(error?.code!=='ENOENT')throw error;
      if(!registryInitPromise)registryInitPromise=(async()=>{
        const profile=await fs.readFile(legacyProfile,'utf8').catch(readError=>readError?.code==='ENOENT'?'':Promise.reject(readError));
        const legacy={id:'legacy',name:'Legacy Default',tunnelId:parseTunnelId(profile),port:25836,legacy:true,autoReconnect:false,createdAt:new Date().toISOString()};
        const registry={version:1,instances:[legacy]};
        await saveRegistry(registry);
        return registry;
      })();
      try{return await registryInitPromise;}finally{registryInitPromise=null;}
    }
  }
  async function syncLegacyProfile(registry){
    const profile=await fs.readFile(legacyProfile,'utf8').catch(error=>error?.code==='ENOENT'?'':Promise.reject(error));
    registry.instances=registry.instances.map(item=>item.id==='legacy'?{...item,tunnelId:parseTunnelId(profile)}:item);
    return registry;
  }
  async function getInstance(id){
    if(id!=='legacy'&&!/^[0-9a-f-]{36}$/i.test(String(id)))throw Error('Invalid Tunnel instance ID.');
    const registry=await readRegistry(),instance=registry.instances.find(item=>item.id===id);
    if(!instance)throw Error('Tunnel instance not found.');
    return {registry,instance};
  }
  async function protectSecret(secret,file){
    await fs.mkdir(path.dirname(file),{recursive:true});
    const script="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$v=[Console]::In.ReadToEnd();$b=[Text.Encoding]::UTF8.GetBytes($v);$p=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine);[Console]::Out.Write('TDAPI2:'+[Convert]::ToBase64String($p))";
    const encrypted=execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{input:secret,encoding:'utf8',windowsHide:true,stdio:['pipe','pipe','pipe']}).trim();
    if(!encrypted.startsWith('TDAPI2:'))throw Error('Could not encrypt the API Key with Windows DPAPI.');
    const temp=file+'.tmp-'+process.pid;
    await fs.writeFile(temp,encrypted,{encoding:'utf8',mode:0o600});
    await fs.rename(temp,file);
  }
  async function revealSecret(file){
    const script="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$v=[IO.File]::ReadAllText($env:TD_CREDENTIAL_FILE).Trim();if(!$v.StartsWith('TDAPI2:')){throw 'Unsupported credential format'};$b=[Convert]::FromBase64String($v.Substring(7));$p=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine);[Console]::Out.Write([Text.Encoding]::UTF8.GetString($p))";
    return execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,TD_CREDENTIAL_FILE:file}}).trim();
  }
  // The Bridge command is owned by this install root; older profiles may still point at another install (e.g. AppData\Local).
  function profileText(instance){
    return [
      'config_version: 1','control_plane:','  base_url: "https://api.openai.com"',
      '  tunnel_id: '+JSON.stringify(instance.tunnelId),'  api_key: "env:CONTROL_PLANE_API_KEY"',
      'health:','  listen_addr: '+JSON.stringify('127.0.0.1:'+instance.port),
      'admin_ui:','  open_browser: false','log:','  level: info','  format: json',
      'mcp:','  commands:','    - channel: main','      command: '+JSON.stringify(bridgeCommand),''
    ].join(String.fromCharCode(10));
  }
  async function syncBridgeCommand(id,instance){
    if(instance.legacy)return;
    const file=profileFile(id);
    const text=await fs.readFile(file,'utf8').catch(()=> '');
    if(text.includes(JSON.stringify(bridgeCommand)))return;
    await fs.writeFile(file,profileText(instance),'utf8');
  }
  async function isListening(port){if(options.probePort)return await options.probePort(port);try{const response=await fetch('http://127.0.0.1:'+port+'/readyz',{signal:AbortSignal.timeout(1200)});return response.ok&&(await response.text()).trim()==='ready';}catch{return false;}}
  async function readPid(id){try{return Number((await fs.readFile(pidFile(id),'utf8')).trim())||0;}catch{return 0;}}
  function pidAlive(pid){if(!pid)return false;try{process.kill(pid,0);return true;}catch{return false;}}
  async function bridgeReady(instance){
    try{
      const status=JSON.parse(await fs.readFile(bridgeStatusFile(instance.id),'utf8'));
      return status.startupId===instance.startupId&&status.ready===true&&Number(status.toolsCount)>0&&pidAlive(Number(status.bridgePid));
    }catch{return false;}
  }
  async function statusOf(instance){
    const listening=await isListening(instance.port);
    let pid=await readPid(instance.id);
    if(!pidAlive(pid)||!await verifyManagedProcess(pid,instance.id)){
      const discovered=await findManagedPid(instance.id);
      if(discovered&&await verifyManagedProcess(discovered,instance.id)){
        pid=discovered;
        await fs.mkdir(path.dirname(pidFile(instance.id)),{recursive:true});
        await fs.writeFile(pidFile(instance.id),String(pid),{encoding:'utf8',mode:0o600});
      }else pid=0;
    }
    const ready=instance.legacy?listening&&await legacyBridgeReady():listening&&await bridgeReady(instance);
    const bridgeStatus=await fs.readFile(bridgeStatusFile(instance.id),'utf8').then(JSON.parse).catch(()=>null);
    const view=evaluateTunnelStatus({running:listening,ready,toolsCount:Number(bridgeStatus?.toolsCount)||0,waitingSince:mcpWaitingSince.get(instance.id)});
    if(view.waitingSince)mcpWaitingSince.set(instance.id,view.waitingSince);else mcpWaitingSince.delete(instance.id);
    return {...instance,running:listening,ready,statusState:view.state,statusText:view.text,bridgeStatus,pid:pidAlive(pid)?pid:null,logFile:logFile(instance.id),profileFile:profileFile(instance.id)};
  }
  async function legacyBridgeReady(){
    try{const status=JSON.parse(await fs.readFile(bridgeStatusFile('legacy'),'utf8'));return status.startupId===options.legacyStartupId?.()&&status.ready===true&&Number(status.toolsCount)>0&&pidAlive(Number(status.bridgePid));}catch{return false;}
  }
  async function list(){
    const registry=await syncLegacyProfile(await readRegistry());
    return Promise.all(registry.instances.map(statusOf));
  }
  // Every Tunnel writes its own activity.jsonl and tunnel-client.log inside its data folder; the Legacy Tunnel keeps the shared Dashboard root.
  async function logSources(){
    const registry=await syncLegacyProfile(await readRegistry());
    return registry.instances.map(instance=>({id:instance.id,name:String(instance.name||instance.id),legacy:instance.legacy===true,tunnelId:String(instance.tunnelId||''),directory:usageDir(instance.id),activityFile:path.join(usageDir(instance.id),'activity.jsonl'),logFile:logFile(instance.id)}));
  }
  async function create({name,tunnelId,apiKey}){
    return withRegistryLock(async()=>{
      name=String(name||'').trim();tunnelId=String(tunnelId||'').trim();apiKey=String(apiKey||'').trim();
      if(!validTunnelName(name))throw Error('Name must be 1-48 characters (letters, numbers, spaces, . _ -).');
      if(!validTunnelId(tunnelId))throw Error('Invalid Tunnel ID format.');
      if(apiKey.length<20||apiKey.length>4096)throw Error('Invalid API Key.');
      const registry=await syncLegacyProfile(await readRegistry());
      if(registry.instances.some(item=>item.tunnelId===tunnelId))throw Error('This Tunnel ID is already registered.');
      const used=new Set(registry.instances.map(item=>Number(item.port)));
      const port=await allocateTunnelPort(used);
      const id=randomUUID(),instance={id,name,tunnelId,port,legacy:false,autoReconnect:false,createdAt:new Date().toISOString()};
      await fs.mkdir(instanceDir(id),{recursive:true});
      await protectSecret(apiKey,credentialFile(id));
      await fs.writeFile(profileFile(id),profileText(instance),'utf8');
      registry.instances.push(instance);
      await saveRegistry(registry);
      return statusOf(instance);
    });
  }
  async function update(id,{name,tunnelId,apiKey,autoReconnect}){
    if(locks.has(id))throw Error('A Tunnel action is already in progress.');
    const task=withRegistryLock(async()=>{
      const {registry,instance}=await getInstance(id);
      await syncLegacyProfile(registry);
      if(instance.legacy)throw Error('Edit the Legacy Default Tunnel from the existing Overview + Settings controls.');
      if(await isListening(instance.port))throw Error('Stop this Tunnel before changing its settings.');
      const next={...instance};
      if(name!==undefined){next.name=String(name).trim();if(!validTunnelName(next.name))throw Error('Invalid Tunnel name.');}
      if(tunnelId!==undefined){next.tunnelId=String(tunnelId).trim();if(!validTunnelId(next.tunnelId))throw Error('Invalid Tunnel ID format.');if(registry.instances.some(item=>item.id!==id&&item.tunnelId===next.tunnelId))throw Error('This Tunnel ID is already registered.');}
      if(apiKey!==undefined){const key=String(apiKey).trim();if(key.length<20||key.length>4096)throw Error('Invalid API Key.');await protectSecret(key,credentialFile(id));}
      if(autoReconnect!==undefined)next.autoReconnect=autoReconnect===true;
      await fs.writeFile(profileFile(id),profileText(next),'utf8');
      registry.instances=registry.instances.map(item=>item.id===id?next:item);
      await saveRegistry(registry);
      return statusOf(next);
    });
    locks.set(id,task);
    try{return await task;}finally{if(locks.get(id)===task)locks.delete(id);}
  }
  async function setReconnectPreference(id,enabled,extra={}){
    await withRegistryLock(async()=>{const registry=await readRegistry();registry.instances=registry.instances.map(item=>item.id===id?{...item,autoReconnect:enabled,...extra}:item);await saveRegistry(registry);});
  }
  async function persistReconnectState(id){
    const retry=reconnectState.get(id);
    const hf=healthFailures.get(id)||0;
    await withRegistryLock(async()=>{
      const registry=await readRegistry();
      registry.instances=registry.instances.map(item=>item.id===id?{...item,
        reconnectAttempts:retry?retry.attempts:0,
        reconnectNextAt:retry?retry.nextAt:0,
        healthFailures:hf,
        ...(retry&&retry.lastError!==undefined?{lastError:retry.lastError}:{})
      }:item);
      await saveRegistry(registry);
    });
  }
  async function verifyManagedProcess(pid,id){
    const quote=value=>String(value).replaceAll("'","''");
    const script="$p=Get-CimInstance Win32_Process -Filter 'ProcessId="+Number(pid)+"' -ErrorAction SilentlyContinue; if($p -and $p.ExecutablePath -ieq '"+quote(tunnelExe)+"' -and $p.CommandLine.Contains('"+quote(profileFile(id))+"')){'MATCH'}else{'NO_MATCH'}";
    try{return execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,timeout:8000}).trim()==='MATCH';}catch{return false;}
  }
  async function resetSessionUsage(id){
    const reset={startedAt:new Date().toISOString(),inputTokens:0,outputTokens:0,totalTokens:0};
    const file=sessionUsageFile(id),temp=file+'.tmp-'+process.pid;
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.writeFile(temp,JSON.stringify(reset),'utf8');
    await fs.rename(temp,file);
  }
  async function findManagedPid(id){
    const quote=value=>String(value).replaceAll("'","''");
    const script="$p=Get-CimInstance Win32_Process | Where-Object {$_.ExecutablePath -ieq '"+quote(tunnelExe)+"' -and $_.CommandLine.Contains('"+quote(profileFile(id))+"')} | Select-Object -First 1; if($p){[Console]::Out.Write([string]$p.ProcessId)}";
    try{return Number(execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,timeout:8000}).trim())||0;}catch{return 0;}
  }
  async function waitForReady(instance,timeoutMs=90000,processState){
    const until=Date.now()+timeoutMs;
    while(Date.now()<until){
      if(processState?.launchError)throw Error('Tunnel Client spawn failed: '+processState.launchError);
      if(processState?.exitInfo)throw Error('Tunnel Client exited before Bridge readiness (code '+processState.exitInfo.code+', signal '+processState.exitInfo.signal+'). Check '+logFile(instance.id));
      if(await isListening(instance.port)&&await bridgeReady(instance))return true;
      await delay(500);
    }
    throw Error('Tunnel '+instance.name+' did not become ready. Check '+logFile(instance.id));
  }
  async function start(id,{automatic=false}={}){
    if(shuttingDown)throw Error('Tunnel manager is shutting down.');
    const startLock=startLocks.get(id);if(startLock)return startLock;
    if(locks.has(id))throw Error('A Tunnel action is already in progress.');
    const task=(async()=>{
      const {instance}=await getInstance(id);
      if(instance.legacy)throw Error('Use the Legacy Default Tunnel controls.');
      if(await isListening(instance.port)&&await bridgeReady(instance))return {ok:true,alreadyRunning:true,...await statusOf(instance)};
      if(await isListening(instance.port)&&!automatic)throw Error('This Tunnel listener is active but Bridge readiness is not confirmed; leaving the active session untouched.');
      let pid=await readPid(id);if(!pid)pid=await findManagedPid(id);
      if(pidAlive(pid)){
        if(!await verifyManagedProcess(pid,id))throw Error('Saved PID belongs to another process; refusing to modify it.');
        if(!automatic)throw Error('This Tunnel Client process is already running but its health listener is unavailable; refusing to launch a duplicate.');
        try{execFileSync('taskkill.exe',['/PID',String(pid),'/T','/F'],{stdio:'ignore',windowsHide:true});}catch{}
        for(let i=0;i<40;i++){if(!pidAlive(pid)&&!(await isListening(instance.port)))break;await delay(250);}
        if(pidAlive(pid)||await isListening(instance.port))throw Error('Verified Tunnel Client process did not stop cleanly; refusing to launch a duplicate.');
      }
      await fs.rm(pidFile(id),{force:true});
      if(!await portAvailable(instance.port))throw Error('Tunnel health port '+instance.port+' is occupied by another process; refusing to launch this instance.');
      await fs.access(tunnelExe).catch(()=>{throw Error('Tunnel Client executable is not installed. Start the Legacy Default Tunnel once to install it, then retry.');});
      await syncBridgeCommand(id,instance);
      const key=await revealSecret(credentialFile(id));
      if(!key)throw Error('No API Key is saved for this Tunnel.');
      const startupId=randomUUID();
      const dataDir=usageDir(id);
      await fs.mkdir(dataDir,{recursive:true});
      await fs.rm(bridgeStatusFile(id),{force:true});
      const env={...process.env,CONTROL_PLANE_API_KEY:key,TUNNEL_DASHBOARD_PROJECT:typeof project==='function'?await project():project,TUNNEL_DASHBOARD_MEMORY_PROJECT:process.env.TUNNEL_DASHBOARD_MEMORY_PROJECT||'',TUNNEL_DASHBOARD_SERENA_EXE:serenaExe,TUNNEL_DASHBOARD_STARTUP_ID:startupId,TUNNEL_DASHBOARD_BRIDGE_STATUS_FILE:bridgeStatusFile(id),TUNNEL_DASHBOARD_DATA_DIR:dataDir,TUNNEL_DASHBOARD_INSTANCE_ID:id};
      const child=spawn(tunnelExe,['run','--profile-file',profileFile(id),'--log.file',logFile(id),'--log.format','json'],{cwd:path.dirname(profileFile(id)),env,stdio:'ignore',windowsHide:true});
      const processState={launchError:'',exitInfo:null};
      child.once('error',error=>{processState.launchError=error.message;});
      child.once('exit',(code,signal)=>{processState.exitInfo={code,signal};});
      if(!child.pid)throw Error(processState.launchError||'Windows could not create the Tunnel Client process.');
      await fs.writeFile(pidFile(id),String(child.pid),{encoding:'utf8',mode:0o600});
      child.unref();
      const updated={...instance,startupId,autoReconnect:true};delete updated.lastError;
      await withRegistryLock(async()=>{const registry=await readRegistry();registry.instances=registry.instances.map(item=>item.id===id?updated:item);await saveRegistry(registry);});
      try{await waitForReady(updated,90000,processState);}catch(error){const log=await fs.readFile(logFile(id),'utf8').catch(()=> '');if(isAuthOrRateLimitFailure(error?.message)||isAuthOrRateLimitFailure(log)){await setReconnectPreference(id,false,{lastError:'Auto Reconnect paused after an authentication or rate-limit response.'});}healthFailures.delete(id);reconnectState.delete(id);await persistReconnectState(id).catch(()=>{});throw error;}
      await resetSessionUsage(id);
      healthFailures.delete(id);reconnectState.delete(id);
      await persistReconnectState(id).catch(()=>{});
      return {ok:true,...await statusOf(updated)};
    })();
    locks.set(id,task);startLocks.set(id,task);
    try{return await task;}finally{if(locks.get(id)===task)locks.delete(id);if(startLocks.get(id)===task)startLocks.delete(id);}
  }
  async function stop(id,{preserveAutoReconnect=false}={}){
    if(locks.has(id))throw Error('A Tunnel action is already in progress.');
    const task=(async()=>{
      const {instance}=await getInstance(id);
      if(instance.legacy)throw Error('Use the Legacy Default Tunnel controls.');
      let pid=await readPid(id);if(!pid)pid=await findManagedPid(id);
      if(!pid){if(await isListening(instance.port))throw Error('Tunnel listener is active but no managed PID is recorded; refusing to stop an unknown process.');if(!preserveAutoReconnect)await setReconnectPreference(id,false);return {ok:true,alreadyStopped:true};}
      if(pidAlive(pid)){
        if(!await verifyManagedProcess(pid,id))throw Error('Saved PID does not belong to this Tunnel Client/profile; refusing to stop it.');
        try{execFileSync('taskkill.exe',['/PID',String(pid),'/T','/F'],{stdio:'ignore',windowsHide:true});}catch{}
      }
      for(let i=0;i<40;i++){if(!pidAlive(pid)&&!(await isListening(instance.port)))break;await delay(250);}
      if(pidAlive(pid)||await isListening(instance.port))throw Error('Tunnel process or listener is still active; PID file and logs were preserved.');
      await fs.rm(pidFile(id),{force:true});
      if(!preserveAutoReconnect)await setReconnectPreference(id,false);
      healthFailures.delete(id);reconnectState.delete(id);
      await persistReconnectState(id).catch(()=>{});
      return {ok:true,stopped:true};
    })();
    locks.set(id,task);
    try{return await task;}finally{if(locks.get(id)===task)locks.delete(id);}
  }
  async function remove(id){
    if(id==='legacy')throw Error('The Legacy Default Tunnel cannot be removed here.');
    if(locks.has(id)||startLocks.has(id))throw Error('A Tunnel action is already in progress.');
    const task=withRegistryLock(async()=>{
      const {registry,instance}=await getInstance(id);
      if(instance.legacy)throw Error('The Legacy Default Tunnel cannot be removed here.');
      if(instance.autoReconnect){instance.autoReconnect=false;await saveRegistry(registry);}
      const pid=await readPid(id);
      if(pidAlive(pid)){
        if(!await verifyManagedProcess(pid,id))throw Error('Saved PID belongs to another process; refusing to delete this Tunnel.');
        throw Error('Stop this Tunnel before deleting it.');
      }
      if(await isListening(instance.port))throw Error('Tunnel listener is still active; refusing to delete this Tunnel.');
      const archiveRoot=path.join(store,'tunnel-archive'),archiveDir=path.join(archiveRoot,id);
      await fs.mkdir(archiveRoot,{recursive:true});
      let archived=false;
      try{await fs.rename(instanceDir(id),archiveDir);archived=true;}catch(error){if(error?.code!=='ENOENT')throw error;}
      registry.instances=registry.instances.filter(item=>item.id!==id);
      try{await saveRegistry(registry);}catch(error){if(archived)await fs.rename(archiveDir,instanceDir(id)).catch(()=>{});throw error;}
      await fs.rm(credentialFile(id),{force:true});
      await fs.rm(pidFile(id),{force:true});
      return {ok:true,deleted:true,archived,credentialRemoved:true};
    });
    locks.set(id,task);
    try{return await task;}finally{if(locks.get(id)===task)locks.delete(id);}
  }
  async function pauseReconnect(id){
    await setReconnectPreference(id,false);
    healthFailures.delete(id);reconnectState.delete(id);
    await persistReconnectState(id).catch(()=>{});
    const pending=startLocks.get(id);
    if(pending)await pending.catch(()=>{});
    // A start already in flight can persist autoReconnect=true after the first pause.
    await setReconnectPreference(id,false);
    healthFailures.delete(id);reconnectState.delete(id);
    await persistReconnectState(id).catch(()=>{});
  }
  async function monitor(){
    if(shuttingDown)return;
    const registry=await readRegistry();
    // Hydrate in-memory reconnect progress from the persisted registry so a Dashboard
    // restart does not reset attempts, backoff timing, or health-failure counts.
    for(const instance of registry.instances){
      if(!reconnectState.has(instance.id)&&(instance.reconnectAttempts||instance.reconnectNextAt)){
        reconnectState.set(instance.id,{attempts:Number(instance.reconnectAttempts)||0,nextAt:Number(instance.reconnectNextAt)||0,...(instance.lastError?{lastError:instance.lastError}:{})});
      }
      if(!healthFailures.has(instance.id)&&instance.healthFailures){
        healthFailures.set(instance.id,Number(instance.healthFailures)||0);
      }
    }
    for(const instance of registry.instances){
      if(instance.legacy||!instance.autoReconnect||locks.has(instance.id)||reconnectLocks.has(instance.id))continue;
      if(await isListening(instance.port)&&await bridgeReady(instance)){healthFailures.delete(instance.id);reconnectState.delete(instance.id);await persistReconnectState(instance.id).catch(()=>{});continue;}
      const failures=(healthFailures.get(instance.id)||0)+1;healthFailures.set(instance.id,failures);
      await persistReconnectState(instance.id).catch(()=>{});
      if(failures<3)continue;
      const retry=reconnectState.get(instance.id)||{attempts:0,nextAt:0};
      if(Date.now()<retry.nextAt)continue;
      if(retry.attempts>=12){await setReconnectPreference(instance.id,false,{lastError:'Auto Reconnect stopped after 12 unsuccessful attempts.'});reconnectState.delete(instance.id);await persistReconnectState(instance.id).catch(()=>{});continue;}
      retry.attempts++;
      retry.nextAt=Date.now()+[5000,10000,20000,40000,60000][Math.min(retry.attempts-1,4)];
      reconnectState.set(instance.id,retry);
      await persistReconnectState(instance.id).catch(()=>{});
      reconnectLocks.add(instance.id);
      void start(instance.id,{automatic:true}).then(()=>{healthFailures.delete(instance.id);reconnectState.delete(instance.id);void persistReconnectState(instance.id).catch(()=>{});}).catch(error=>{retry.lastError=String(error?.message||error).slice(0,180);reconnectState.set(instance.id,retry);void persistReconnectState(instance.id).catch(()=>{});}).finally(()=>reconnectLocks.delete(instance.id));
    }
  }
  async function shutdown(){
    shuttingDown=true;
    await Promise.all([...new Set(startLocks.values())].map(task=>task.catch(()=>{})));
    const registry=await readRegistry(),results=[];
    for(const instance of registry.instances){
      if(instance.legacy)continue;
      const pending=locks.get(instance.id);
      if(pending)await pending.catch(()=>{});
      try{results.push({id:instance.id,...await stop(instance.id,{preserveAutoReconnect:true})});}
      catch(error){results.push({id:instance.id,ok:false,error:String(error?.message||error)});}
    }
    return results;
  }
  return {list,create,update,start,stop,remove,pauseReconnect,monitor,logSources,shutdown};
}
