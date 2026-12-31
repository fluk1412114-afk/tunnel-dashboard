import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE = path.join(ROOT, 'remote-mcp-bridge');
// The repository root has no node_modules; these are the exact MCP client files the Bridge itself uses.
const { Client } = await import(pathToFileURL(path.join(BRIDGE, 'node_modules/@modelcontextprotocol/client/dist/index.mjs')).href);
const { StdioClientTransport } = await import(pathToFileURL(path.join(BRIDGE, 'node_modules/@modelcontextprotocol/client/dist/stdio.mjs')).href);

async function freePort() {
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

function portClosed(port) {
  return new Promise(resolve => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(true));
  });
}

test('secondary Tunnel Bridge leaves host-global desktop and stream services to the Legacy Bridge', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'td-secondary-bridge-data-'));
  const streamPort = await freePort();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(BRIDGE, 'index.mjs')],
    cwd: BRIDGE,
    env: {
      ...process.env,
      TUNNEL_DASHBOARD_INSTANCE_ID: 'secondary-test',
      TUNNEL_DASHBOARD_SKIP_HANDOVER: '1',
      TUNNEL_DASHBOARD_SERENA_ENABLED: '0',
      TUNNEL_DASHBOARD_CLAUDE_HTTP: '0',
      TUNNEL_DASHBOARD_SCREEN_STREAM_PORT: String(streamPort),
      TUNNEL_DASHBOARD_DATA_DIR: dataDir,
      TUNNEL_DASHBOARD_NATIVE_CAPTURE: '0'
    }
  });
  const client = new Client({ name: 'secondary-bridge-test', version: '1.0.0' });
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map(tool => tool.name);
    assert.equal(names.some(name => name.startsWith('computer_')), false, 'secondary Bridge must not register desktop computer tools');
    assert.equal(names.includes('desktop_click'), false, 'secondary Bridge must not register desktop input tools');
    assert.equal(names.includes('desktop_screenshot'), false, 'secondary Bridge must not register desktop capture tools');
    assert.equal(names.includes('system_info'), true, 'secondary Bridge still serves MCP tools');
    assert.equal(await portClosed(streamPort), true, 'secondary Bridge must not bind the screen stream port');
  } finally {
    await client.close().catch(() => {});
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
});
