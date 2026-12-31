import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE = path.join(ROOT, 'remote-mcp-bridge');
const { Client } = await import(pathToFileURL(path.join(BRIDGE, 'node_modules/@modelcontextprotocol/client/dist/index.mjs')).href);
const { StdioClientTransport } = await import(pathToFileURL(path.join(BRIDGE, 'node_modules/@modelcontextprotocol/client/dist/stdio.mjs')).href);

const resultText = result => (result?.content || []).map(item => String(item.text || '')).join(' ');
const parse = result => JSON.parse(resultText(result));

async function startBridge() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'td-bgjob-data-'));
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
  const client = new Client({ name: 'bgjob-test', version: '1.0.0' });
  await client.connect(transport);
  return { client, dataDir, close: async () => { await client.close().catch(() => {}); await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {}); } };
}

const bridge = await startBridge();
after(async () => { await bridge.close(); });

test('start returns job id and completes', async () => {
  const r = await bridge.client.callTool({ name: 'run_powershell_start', arguments: { command: "Write-Output 'hello-bg'" } });
  assert.equal(r.isError, undefined, resultText(r));
  const j = parse(r);
  assert.match(j.jobId, /^[0-9a-f-]{36}$/);
  assert.equal(j.status, 'running');
  // wait for completion
  let status;
  for (let i = 0; i < 50; i++) {
    const s = await bridge.client.callTool({ name: 'run_powershell_status', arguments: { jobId: j.jobId } });
    status = parse(s);
    if (['completed','failed','cancelled','timeout'].includes(status.status)) break;
    await new Promise(res => setTimeout(res, 200));
  }
  assert.equal(status.status, 'completed');
  const out = await bridge.client.callTool({ name: 'run_powershell_output', arguments: { jobId: j.jobId, stream: 'stdout' } });
  const o = parse(out);
  assert.match(o.output.chunk, /hello-bg/);
});

test('cancel terminates a long job', async () => {
  const r = await bridge.client.callTool({ name: 'run_powershell_start', arguments: { command: 'Start-Sleep 60' } });
  const j = parse(r);
  const c = await bridge.client.callTool({ name: 'run_powershell_cancel', arguments: { jobId: j.jobId, reason: 'test' } });
  const cj = parse(c);
  assert.equal(cj.status, 'cancelled');
  const s = await bridge.client.callTool({ name: 'run_powershell_status', arguments: { jobId: j.jobId } });
  assert.equal(parse(s).status, 'cancelled');
});

test('invalid job id is rejected', async () => {
  const r = await bridge.client.callTool({ name: 'run_powershell_status', arguments: { jobId: 'not-a-uuid' } });
  assert.equal(r.isError, true);
  assert.match(resultText(r), /Invalid job id/);
});

test('timeout status reported', async () => {
  const r = await bridge.client.callTool({ name: 'run_powershell_start', arguments: { command: 'Start-Sleep 60', timeoutMs: 1000 } });
  const j = parse(r);
  let status;
  for (let i = 0; i < 50; i++) {
    const s = await bridge.client.callTool({ name: 'run_powershell_status', arguments: { jobId: j.jobId } });
    status = parse(s);
    if (['completed','failed','cancelled','timeout'].includes(status.status)) break;
    await new Promise(res => setTimeout(res, 200));
  }
  assert.equal(status.status, 'timeout');
});
