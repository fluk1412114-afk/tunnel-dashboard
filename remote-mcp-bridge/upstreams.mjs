import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import * as z from 'zod/v4';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const PROFILE = process.env.USERPROFILE || os.homedir();
const PROJECT = 'C:\\Project';
const SERENA_EXE = path.join(PROFILE, '.local', 'bin', 'serena.exe');
const EXPECTED_DC_VERSION = '0.3.4';
const connectedClients = [];
const upstreamStatuses = [];

async function findDesktopCommanderEntry() {
  const cacheRoot = path.join(
    process.env.LOCALAPPDATA || path.join(PROFILE, 'AppData', 'Local'),
    'npm-cache',
    '_npx'
  );
  const folders = await fs.readdir(cacheRoot, { withFileTypes: true });
  for (const folder of folders.filter(item => item.isDirectory()).sort((a, b) => b.name.localeCompare(a.name))) {
    const packageRoot = path.join(cacheRoot, folder.name, 'node_modules', '@wonderwhy-er', 'desktop-commander');
    try {
      const metadata = JSON.parse(await fs.readFile(path.join(packageRoot, 'package.json'), 'utf8'));
      if (metadata.name !== '@wonderwhy-er/desktop-commander' || metadata.version !== EXPECTED_DC_VERSION) continue;
      const entry = path.join(packageRoot, 'dist', 'index.js');
      await fs.access(entry);
      return entry;
    } catch {
      // Ignore unrelated npx cache entries.
    }
  }
  throw new Error(`Desktop Commander ${EXPECTED_DC_VERSION} was not found in the local npx cache.`);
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
  await attachUpstream(server, {
    key: 'serena',
    label: 'Serena',
    command: SERENA_EXE,
    args: [
      'start-mcp-server',
      '--project', PROJECT,
      '--agent-interface', 'tools',
      '--context', 'desktop-app'
    ],
    cwd: PROJECT
  });

  try {
    const desktopCommanderEntry = await findDesktopCommanderEntry();
    await attachUpstream(server, {
      key: 'desktop_commander',
      label: 'Desktop Commander',
      command: process.execPath,
      args: [desktopCommanderEntry],
      cwd: PROJECT
    });
  } catch (error) {
    upstreamStatuses.push({
      name: 'Desktop Commander',
      connected: false,
      tools: 0,
      error: error?.message || String(error)
    });
  }

  server.registerTool('upstream_status', {
    title: 'Upstream MCP status',
    description: 'Show connection status and proxied tool counts for Serena and Desktop Commander.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => textResult(upstreamStatuses));

  const total = upstreamStatuses.reduce((sum, item) => sum + item.tools, 0);
  process.stderr.write(`[remote] Upstreams ready: ${total} proxied tools.\n`);

  const shutdown = async () => {
    await Promise.all(connectedClients.map(client => client.close().catch(() => { })));
  };
  process.stdin.once('end', () => { void shutdown(); });
  process.once('SIGINT', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
}
