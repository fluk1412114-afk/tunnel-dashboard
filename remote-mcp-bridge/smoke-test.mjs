import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.dirname(fileURLToPath(import.meta.url));
const sample = path.join(root, 'workspace', 'mcp-smoke-test.txt');
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'index.mjs')], cwd: root });
const client = new Client({ name: 'remote-bridge-smoke-test', version: '1.0.0' });
try {
  await client.connect(transport);
  const tools = await client.listTools();
  console.log('TOOLS', tools.tools.map(t => t.name).join(', '));
  const info = await client.callTool({ name: 'system_info', arguments: {} });
  console.log('SYSTEM_INFO', info.isError ? 'FAIL' : 'PASS');
  const write = await client.callTool({ name: 'write_file', arguments: { path: sample, content: 'REMOTE_BRIDGE_FILE_OK', overwrite: true } });
  console.log('FILE_WRITE', write.isError ? 'FAIL ' + JSON.stringify(write.content) : 'PASS');
  const read = await client.callTool({ name: 'read_file', arguments: { path: sample } });
  console.log('FILE_READ', JSON.stringify(read.content));
  const denied = await client.callTool({ name: 'read_file', arguments: { path: 'C:/Windows/win.ini' } });
  console.log('PATH_GUARD', denied.isError ? 'PASS' : 'FAIL');
  const ps = await client.callTool({ name: 'run_powershell', arguments: { command: "'REMOTE_BRIDGE_POWERSHELL_OK'", cwd: path.join(root, 'workspace') } });
  console.log('POWERSHELL', JSON.stringify(ps.content));
  const shot = await client.callTool({ name: 'desktop_screenshot', arguments: {} });
  console.log('SCREENSHOT', shot.isError ? JSON.stringify(shot.content) : `${shot.content[0]?.mimeType} ${shot.content[0]?.data?.length || 0} base64 chars`);
  const browser = await client.callTool({ name: 'browser_status', arguments: {} });
  console.log('BROWSER_STATUS', JSON.stringify(browser.content));
} finally {
  await client.close().catch(() => {});
  await fs.rm(sample, { force: true }).catch(() => {});
}
