import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import * as z from 'zod/v4';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const PROFILE = process.env.USERPROFILE || os.homedir();
const PROJECT = path.resolve(process.env.TUNNEL_DASHBOARD_PROJECT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const SERENA_EXE = process.env.TUNNEL_DASHBOARD_SERENA_EXE || path.join(PROFILE, '.local', 'bin', 'serena.exe');
const connectedClients = [];
const upstreamStatuses = [];
let upstreamsClosed = false;

export function getUpstreamStatuses() { return upstreamStatuses.map(item => ({ ...item })); }

export async function closeUpstreams() {
  if (upstreamsClosed) return;
  upstreamsClosed = true;
  await Promise.all(connectedClients.map(client => client.close().catch(() => { })));
}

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
        if (typeof input !== 'object' || Array.isArray(input)) {
          return { issues: [{ message: 'Tool arguments must be a JSON object.' }] };
        }
        return { value: input };
      },
      jsonSchema: {
        input: () => schema,
        output: () => ({ type: 'object', additionalProperties: true })
      }
    }
  };
}

function textResult(value) {
  return {
    content: [{
      type: 'text',
      text: typeof value === 'string' ? value : JSON.stringify(value, null, 2)
    }]
  };
}

async function connectWithTimeout(client, transport, label, timeoutMs = 45000) {
  let timer;
  try {
    await Promise.race([
      client.connect(transport),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} connection timed out after ${timeoutMs} ms`)), timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function attachUpstream(server, definition) {
  const client = new Client({
    name: `remote-${definition.key}`,
    version: '1.0.0'
  });
  const transport = new StdioClientTransport({
    command: definition.command,
    args: definition.args,
    cwd: definition.cwd || PROJECT
  });

  try {
    await connectWithTimeout(client, transport, definition.label);
    const result = await client.listTools();
    const tools = result.tools || [];

    for (const tool of tools) {
      const proxyName = `${definition.key}__${tool.name}`;
      server.registerTool(proxyName, {
        title: `${definition.label}: ${tool.title || tool.name}`,
        description: `${tool.description || 'No description supplied by upstream server.'}\n\nProxied from ${definition.label}; upstream tool name: ${tool.name}.`,
        inputSchema: passthroughSchema(tool.inputSchema),
        ...(tool.annotations ? { annotations: tool.annotations } : { annotations: { destructiveHint: true, openWorldHint: true } })
      }, async (args) => {
        try {
          return await client.callTool({ name: tool.name, arguments: args || {} });
        } catch (error) {
          return {
            isError: true,
            content: [{
              type: 'text',
              text: `${definition.label} / ${tool.name}: ${error?.message || String(error)}`
            }]
          };
        }
      });
    }

    connectedClients.push(client);
    upstreamStatuses.push({
      name: definition.label,
      connected: true,
      tools: tools.length,
      prefix: `${definition.key}__`
    });
  } catch (error) {
    await client.close().catch(() => { });
    upstreamStatuses.push({
      name: definition.label,
      connected: false,
      tools: 0,
      error: error?.message || String(error)
    });
  }
}

export async function registerUpstreamTools(server) {
  if (process.env.TUNNEL_DASHBOARD_SERENA_ENABLED !== '0') {
  await attachUpstream(server, {
    key: 'serena',
    label: 'Serena',
    command: SERENA_EXE,
    args: [
      'start-mcp-server',
      '--project', PROJECT,
      '--agent-interface', 'tools',
      '--context', 'desktop-app',
      '--open-web-dashboard', 'false'
    ],
    cwd: PROJECT
  });
  } else {
    upstreamStatuses.push({ name: 'Serena', connected: false, tools: 0, disabled: true });
  }

  server.registerTool('upstream_status', {
    title: 'Upstream MCP status',
    description: 'Show connection status and proxied tool counts for Serena.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => textResult(upstreamStatuses));

  const total = upstreamStatuses.reduce((sum, item) => sum + item.tools, 0);
  process.stderr.write(`[remote] Upstreams ready: ${total} proxied tools.\n`);

  process.stdin.once('end', () => { void closeUpstreams(); });
  process.once('SIGINT', () => { void closeUpstreams(); });
  process.once('SIGTERM', () => { void closeUpstreams(); });
}
