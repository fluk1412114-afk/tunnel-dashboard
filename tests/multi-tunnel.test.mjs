import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {allocateTunnelPort,createTunnelManager,isAuthOrRateLimitFailure,validTunnelId,validTunnelName} from '../multi-tunnel.mjs';

test('validates Tunnel IDs at the API boundary',()=>{
  assert.equal(validTunnelId('tunnel_12345678'),true);
  assert.equal(validTunnelId('tunnel_bad/id'),false);
  assert.equal(validTunnelId(''),false);
});

test('validates display names without allowing path characters',()=>{
  assert.equal(validTunnelName('Production 01'),true);
  assert.equal(validTunnelName('ระบบหลัก'),true);
  assert.equal(validTunnelName('./secrets'),false);
  assert.equal(validTunnelName('bad\\\\path'),false);
  assert.equal(validTunnelName(''),false);
  assert.equal(validTunnelName('x'.repeat(49)),false);
});

test('recognizes auth and rate-limit status codes without matching request IDs',()=>{
  assert.equal(isAuthOrRateLimitFailure('{"request_id":"535467a5-c8b5-4878-b429-d634184aa710"}'),false);
  assert.equal(isAuthOrRateLimitFailure('{"status_code":429}'),true);
  assert.equal(isAuthOrRateLimitFailure('HTTP 401 Unauthorized'),true);
  assert.equal(isAuthOrRateLimitFailure('Request failed with status code 403'),true);
});

test('allocates the first unused and available health port',async()=>{
  const selected=await allocateTunnelPort(new Set([25837,25838]),async port=>port===25839);
  assert.equal(selected,25839);
});

test('fails safely when the configured health port range is exhausted',async()=>{
  await assert.rejects(()=>allocateTunnelPort(new Set(),async()=>false),/No free Tunnel health port/);
});

test('keeps the shared Claude HTTP gateway exclusive to the Legacy Tunnel',async()=>{
  const source=await readFile(new URL('../remote-mcp-bridge/claude-http.mjs',import.meta.url),'utf8');
  assert.match(source,/TUNNEL_DASHBOARD_CLAUDE_HTTP === '0' \|\| \(process\.env\.TUNNEL_DASHBOARD_INSTANCE_ID && process\.env\.TUNNEL_DASHBOARD_INSTANCE_ID !== 'legacy'\)/);
});

test('creates an isolated profile and DPAPI credential without storing the key in metadata',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'td-multi-create-'));
  try{
    const profile=path.join(root,'remote-mcp.yaml'),store=path.join(root,'store'),local=path.join(root,'local');
    const manager=createTunnelManager({store,localStore:local,legacyProfile:profile,legacyCredential:path.join(root,'legacy.dpapi'),tunnelExe:path.join(root,'tunnel-client.exe'),bridgeCommand:'node bridge',project:root,serenaExe:path.join(root,'serena.exe'),probePort:async()=>false});
    const secret='test-api-key-not-real-123456789';
    const item=await manager.create({name:'Second Tunnel',tunnelId:'tunnel_abcdefgh',apiKey:secret});
    const profileText=await fs.readFile(item.profileFile,'utf8');
    const credential=await fs.readFile(path.join(local,'tunnels',item.id,'credential.dpapi'),'utf8');
    const registry=await fs.readFile(path.join(store,'multi-tunnel','registry.json'),'utf8');
    assert.equal(item.port>=25837&&item.port<=25936,true);
    assert.equal(profileText.includes('127.0.0.1:'+item.port),true);
    assert.equal(profileText.includes(secret),false);
    assert.equal(registry.includes(secret),false);
    assert.match(credential,/^TDAPI2:/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('pauseReconnect persists a disabled preference for a managed Tunnel',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'td-multi-pause-'));
  try{
    const manager=createTunnelManager({store:path.join(root,'store'),localStore:path.join(root,'local'),legacyProfile:path.join(root,'remote-mcp.yaml'),legacyCredential:path.join(root,'legacy.dpapi'),tunnelExe:path.join(root,'tunnel-client.exe'),bridgeCommand:'node bridge',project:root,serenaExe:path.join(root,'serena.exe'),probePort:async()=>false});
    const item=await manager.create({name:'Pause Test',tunnelId:'tunnel_pause12345',apiKey:'test-api-key-not-real-123456789'});
    await manager.update(item.id,{autoReconnect:true});
    await manager.pauseReconnect(item.id);
    const current=(await manager.list()).find(value=>value.id===item.id);
    assert.equal(current.autoReconnect,false);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('shutdown blocks new Tunnel starts and preserves reconnect preferences',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'td-multi-shutdown-'));
  try{
    const manager=createTunnelManager({store:path.join(root,'store'),localStore:path.join(root,'local'),legacyProfile:path.join(root,'remote-mcp.yaml'),legacyCredential:path.join(root,'legacy.dpapi'),tunnelExe:path.join(root,'tunnel-client.exe'),bridgeCommand:'node bridge',project:root,serenaExe:path.join(root,'serena.exe'),probePort:async()=>false});
    const item=await manager.create({name:'Shutdown Test',tunnelId:'tunnel_shutdown123',apiKey:'test-api-key-not-real-123456789'});
    await manager.update(item.id,{autoReconnect:true});
    const result=await manager.shutdown();
    assert.equal(result.length,1);
    assert.equal(result[0].ok,true);
    assert.equal((await manager.list()).find(value=>value.id===item.id).autoReconnect,true);
    await assert.rejects(()=>manager.start(item.id),/shutting down/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('imports the existing profile as Legacy Default without rewriting it',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'td-multi-tunnel-'));
  try{
    const profile=path.join(root,'remote-mcp.yaml');
    const original=['config_version: 1','control_plane:','  tunnel_id: "tunnel_12345678"','  api_key: "env:CONTROL_PLANE_API_KEY"','health:','  listen_addr: "127.0.0.1:25836"',''].join(String.fromCharCode(10));
    await fs.writeFile(profile,original,'utf8');
    const manager=createTunnelManager({store:path.join(root,'store'),localStore:path.join(root,'local'),legacyProfile:profile,legacyCredential:path.join(root,'legacy.dpapi'),tunnelExe:path.join(root,'tunnel-client.exe'),bridgeCommand:'node bridge',project:root,serenaExe:path.join(root,'serena.exe'),probePort:async()=>false});
    const [legacy]=await manager.list();
    assert.equal(legacy.id,'legacy');
    assert.equal(legacy.legacy,true);
    assert.equal(legacy.tunnelId,'tunnel_12345678');
    assert.equal(legacy.port,25836);
    assert.equal(await fs.readFile(profile,'utf8'),original);
    const registry=JSON.parse(await fs.readFile(path.join(root,'store','multi-tunnel','registry.json'),'utf8'));
    assert.equal(registry.instances.length,1);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('exposes every Tunnel log file so Live Activity can read non-legacy logs',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'td-multi-logs-'));
  try{
    const store=path.join(root,'store'),local=path.join(root,'local');
    const manager=createTunnelManager({store,localStore:local,legacyProfile:path.join(root,'remote-mcp.yaml'),legacyCredential:path.join(root,'legacy.dpapi'),tunnelExe:path.join(root,'tunnel-client.exe'),bridgeCommand:'node bridge',project:root,serenaExe:path.join(root,'serena.exe'),probePort:async()=>false});
    const item=await manager.create({name:'R2',tunnelId:'tunnel_abcdefgh',apiKey:'test-api-key-not-real-123456789'});
    const sources=await manager.logSources();
    const legacy=sources.find(source=>source.id==='legacy'),managed=sources.find(source=>source.id===item.id);
    assert.equal(legacy.legacy,true);
    assert.equal(legacy.activityFile,path.join(store,'activity.jsonl'));
    assert.equal(legacy.logFile,path.join(store,'tunnel-client.log'));
    assert.equal(managed.legacy,false);
    assert.equal(managed.name,'R2');
    assert.equal(managed.directory,path.join(store,'tunnels',item.id));
    assert.equal(managed.activityFile,path.join(store,'tunnels',item.id,'activity.jsonl'));
    assert.equal(managed.logFile,path.join(store,'tunnels',item.id,'tunnel-client.log'));
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('deletes a stopped managed Tunnel, removes its credential, and archives its files',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'td-multi-delete-'));
  try{
    const store=path.join(root,'store'),local=path.join(root,'local');
    const manager=createTunnelManager({store,localStore:local,legacyProfile:path.join(root,'remote-mcp.yaml'),legacyCredential:path.join(root,'legacy.dpapi'),tunnelExe:path.join(root,'tunnel-client.exe'),bridgeCommand:'node bridge',project:root,serenaExe:path.join(root,'serena.exe'),probePort:async()=>false});
    const item=await manager.create({name:'Delete Test',tunnelId:'tunnel_delete1234',apiKey:'test-api-key-not-real-123456789'});
    await fs.writeFile(path.join(path.dirname(item.profileFile),'tunnel-client.log'),'keep this log','utf8');
    const credential=path.join(local,'tunnels',item.id,'credential.dpapi');
    await manager.update(item.id,{autoReconnect:true});
    const result=await manager.remove(item.id);
    assert.equal(result.deleted,true);
    assert.equal((await manager.list()).some(value=>value.id===item.id),false);
    await assert.rejects(()=>fs.access(credential),{code:'ENOENT'});
    assert.equal(await fs.readFile(path.join(store,'tunnel-archive',item.id,'tunnel-client.log'),'utf8'),'keep this log');
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('persists Multi-Tunnel reconnect progress across manager instances', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'td-multi-dur-'));
  try {
    const store = path.join(root, 'store'), local = path.join(root, 'local');
    const opts = { store, localStore: local, legacyProfile: path.join(root, 'remote-mcp.yaml'), legacyCredential: path.join(root, 'legacy.dpapi'), tunnelExe: path.join(root, 'tunnel-client.exe'), bridgeCommand: 'node bridge', project: root, serenaExe: path.join(root, 'serena.exe'), probePort: async () => false };
    const m1 = createTunnelManager(opts);
    const item = await m1.create({ name: 'Dur', tunnelId: 'tunnel_dur12345', apiKey: 'test-api-key-not-real-123456789' });
    await m1.update(item.id, { autoReconnect: true });
    for (let i = 0; i < 3; i++) await m1.monitor();
    const reg1 = JSON.parse(await fs.readFile(path.join(store, 'multi-tunnel', 'registry.json'), 'utf8'));
    const before = reg1.instances.find(value => value.id === item.id);
    assert.ok((before.reconnectAttempts || 0) >= 1);
    const m2 = createTunnelManager(opts);
    await m2.monitor();
    const reg2 = JSON.parse(await fs.readFile(path.join(store, 'multi-tunnel', 'registry.json'), 'utf8'));
    const after = reg2.instances.find(value => value.id === item.id);
    assert.equal(after.reconnectAttempts, before.reconnectAttempts);
    assert.ok((after.reconnectNextAt || 0) > 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
