import { Client } from '@modelcontextprotocol/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const PROFILE = process.env.USERPROFILE || os.homedir();
const DATA_ROOT = path.resolve(process.env.TUNNEL_DASHBOARD_DATA_DIR || path.join(process.env.APPDATA || path.join(PROFILE, 'AppData', 'Roaming'), 'TunnelDashboard'));
const tokenPath = path.join(DATA_ROOT, 'claude-connector-token.txt');
const token = process.env.TUNNEL_DASHBOARD_CLAUDE_TOKEN?.trim() || (await fs.readFile(tokenPath, 'utf8')).trim();
if (token.length < 32) throw new Error('Claude Connector token is missing or invalid. Start Tunnel Dashboard first.');

const port = Number(process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP_PORT || 38472);
const endpoint = process.env.TUNNEL_DASHBOARD_CLAUDE_MCP_URL || `http://127.0.0.1:${port}/mcp`;
let client = new Client({ name: 'claude-desktop-bridge-proxy', version: '1.0.0' });
let transport = null;
const server = new McpServer({ name: 'remote-mcp-bridge-claude-desktop', version: '1.0.0' });

function passthroughSchema(sourceSchema) {
  const schema = sourceSchema && typeof sourceSchema === 'object'
    ? sourceSchema
    : { type: 'object', properties: {}, additionalProperties: true };
  return {
    '~standard': {
      version: 1,
      vendor: 'remote',
      validate(value) {
        const input = value ?? {};
        if (typeof input !== 'object' || Array.isArray(input)) return { issues: [{ message: 'Tool arguments must be a JSON object.' }] };
        return { value: input };
      },
      jsonSchema: { input: () => schema, output: () => ({ type: 'object', additionalProperties: true }) }
    }
  };
}

async function openSession() {
  transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } }
  });
  await client.connect(transport);
  const result = await client.listTools();
  return result.tools || [];
}
// Claude starts this proxy before the Dashboard/Bridge may be up; retry instead of exiting.
let tools;
for (let attempt = 0; ; attempt++) {
  try { tools = await openSession(); break; }
  catch (error) {
    if (attempt >= 59) throw error;
    await new Promise(resolve => setTimeout(resolve, 2000));
    client = new Client({ name: 'claude-desktop-bridge-proxy', version: '1.0.0' });
  }
}
for (const tool of tools || []) {
  server.registerTool(tool.name, {
    title: tool.title || tool.name,
    description: tool.description || 'Proxied from the active Tunnel Dashboard MCP Bridge.',
    inputSchema: passthroughSchema(tool.inputSchema),
    ...(tool.annotations ? { annotations: tool.annotations } : { annotations: { destructiveHint: true, openWorldHint: true } })
  }, async args => {
    try {
      return await callToolWithRecovery(tool.name, args);
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: `Bridge / ${tool.name}: ${error?.message || String(error)}` }] };
    }
  });
}

async function callToolWithRecovery(name, args) {
  try {
    return await client.callTool({ name, arguments: args || {} });
  } catch (error) {
    // A restarted Bridge drops the old MCP session; open a fresh one and retry once.
    await client.close().catch(() => {});
    client = new Client({ name: 'claude-desktop-bridge-proxy', version: '1.0.0' });
    await openSession();
    return await client.callTool({ name, arguments: args || {} });
  }
}

const stdio = new StdioServerTransport();
await server.connect(stdio);
process.stderr.write(`[claude-proxy] Connected to active Bridge; ${tools.length} tools available over STDIO.\\n`);

let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await client.close().catch(() => {});
  await server.close().catch(() => {});
}
process.stdin.once('end', () => { void close(); });
process.stdin.once('close', () => { void close(); });
process.once('SIGINT', () => { void close(); });
process.once('SIGTERM', () => { void close(); });
