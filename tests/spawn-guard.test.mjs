import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE = path.join(ROOT, 'remote-mcp-bridge');
// The repository root has no node_modules; these are the exact MCP client files the Bridge itself uses.
const { Client } = await import(pathToFileURL(path.join(BRIDGE, 'node_modules/@modelcontextprotocol/client/dist/index.mjs')).href);
const { StdioClientTransport } = await import(pathToFileURL(path.join(BRIDGE, 'node_modules/@modelcontextprotocol/client/dist/stdio.mjs')).href);

const resultText = result => (result?.content || []).map(item => String(item.text || '')).join(' ');
const isAlive = pid => {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
};
const pidLines = async file => (await fs.readFile(file, 'utf8')).trim().split(/\r?\n/).filter(Boolean);

async function waitUntil(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return predicate();
}

async function readPidFile(file) {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const value = Number((await fs.readFile(file, 'utf8')).trim());
      if (Number.isInteger(value) && value > 0) return value;
    } catch { }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('PID file was not written: ' + file);
}

async function startBridge() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'td-spawn-guard-data-'));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(BRIDGE, 'index.mjs')],
    cwd: BRIDGE,
    env: {
      ...process.env,
      TUNNEL_DASHBOARD_SKIP_HANDOVER: '1',
      TUNNEL_DASHBOARD_SKIP_EDGE_LISTENER: '1',
      TUNNEL_DASHBOARD_SERENA_ENABLED: '0',
      TUNNEL_DASHBOARD_CLAUDE_HTTP: '0',
      TUNNEL_DASHBOARD_SCREEN_STREAM: '0',
      TUNNEL_DASHBOARD_ENABLE_DESKTOP_CONTROL: '0',
      TUNNEL_DASHBOARD_DATA_DIR: dataDir
    }
  });
  const client = new Client({ name: 'spawn-guard-test', version: '1.0.0' });
  await client.connect(transport);
  return {
    client,
    close: async () => {
      await client.close().catch(() => { });
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => { });
    }
  };
}

const bridge = await startBridge();
after(async () => { await bridge.close(); });

test('(ก) timeout closes the command process and its child within 5 s', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'td-spawn-guard-timeout-'));
  const parentPidFile = path.join(dir, 'parent.pid');
  const childPidFile = path.join(dir, 'child.pid');
  try {
    const command = "$PID | Set-Content -LiteralPath '" + parentPidFile + "'; $c = Start-Process powershell -ArgumentList '-NoProfile','-Command','Start-Sleep 60' -PassThru; $c.Id | Set-Content -LiteralPath '" + childPidFile + "'; Start-Sleep 60";
    const result = await bridge.client.callTool({ name: 'run_powershell', arguments: { command, cwd: BRIDGE, timeoutMs: 2000 } });
    assert.equal(result.isError, true, 'a 2 s timeout must surface as an error result');
    assert.match(resultText(result), /timed out after 2000 ms/);
    const parentPid = await readPidFile(parentPidFile);
    const childPid = await readPidFile(childPidFile);
    assert.notEqual(childPid, parentPid);
    const gone = await waitUntil(() => !isAlive(parentPid) && !isAlive(childPid), 5000);
    assert.equal(gone, true, 'parent ' + parentPid + ' alive=' + isAlive(parentPid) + ', child ' + childPid + ' alive=' + isAlive(childPid));
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => { });
  }
});

test('(ข) the same command at the same time starts one process and rejects the second call', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'td-spawn-guard-duplicate-'));
  const pidFile = path.join(dir, 'concurrent.pid');
  try {
    const command = "$PID | Add-Content -LiteralPath '" + pidFile + "'; Start-Sleep 3";
    const results = await Promise.all([
      bridge.client.callTool({ name: 'run_powershell', arguments: { command, cwd: BRIDGE, timeoutMs: 20000 } }),
      bridge.client.callTool({ name: 'run_powershell', arguments: { command, cwd: BRIDGE, timeoutMs: 20000 } })
    ]);
    const accepted = results.filter(result => !result.isError);
    const rejected = results.filter(result => result.isError);
    assert.equal(accepted.length, 1, 'exactly one call may run');
    assert.equal(rejected.length, 1, 'the identical concurrent call must be rejected');
    assert.match(resultText(rejected[0]), /already running/);
    const pids = await pidLines(pidFile);
    assert.equal(pids.length, 1, 'exactly one PowerShell process may start');
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => { });
  }
});

test('(ค) a ninth concurrent command is rejected by the 8-process limit', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'td-spawn-guard-limit-'));
  try {
    const calls = [];
    for (let index = 0; index < 9; index++) {
      const command = "$PID | Set-Content -LiteralPath '" + path.join(dir, 'pid-' + index + '.txt') + "'; Start-Sleep 3";
      calls.push(bridge.client.callTool({ name: 'run_powershell', arguments: { command, cwd: BRIDGE, timeoutMs: 20000 } }));
    }
    const results = await Promise.all(calls);
    const accepted = results.filter(result => !result.isError);
    const rejected = results.filter(result => result.isError);
    assert.equal(accepted.length, 8, 'eight commands must be allowed to run');
    assert.equal(rejected.length, 1, 'the ninth command must be rejected');
    assert.match(resultText(rejected[0]), /limit reached \(8 concurrent\)/);
    const pidFiles = (await fs.readdir(dir)).filter(name => name.endsWith('.txt'));
    assert.equal(pidFiles.length, 8, 'exactly eight PowerShell processes may start');
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => { });
  }
});
