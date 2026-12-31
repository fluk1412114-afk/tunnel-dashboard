import test from 'node:test';
import assert from 'node:assert/strict';
import { McpServer, InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';
import * as z from 'zod/v4';
import {
  TOOL_META_KEY,
  withToolMetadata,
  buildToolRegistry,
  verifyToolRegistry,
} from './tool-registry.mjs';

function fakeServer() {
  const calls = [];
  return {
    calls,
    registerTool(...args) {
      calls.push(args);
      return { name: args[0] };
    },
  };
}

test('metadata adapter preserves MCP SDK three-argument registerTool contract and existing _meta', () => {
  const server = fakeServer();
  const adapter = withToolMetadata(server, {
    group: 'Development',
    sourceModule: 'code-tools.mjs',
    capabilities: { edit_block: 'write' },
  });
  const config = { description: 'edit', _meta: { 'vendor.key': { retained: true } } };
  const handler = async () => ({ content: [] });
  adapter.registerTool('edit_block', config, handler);

  assert.equal(server.calls.length, 1);
  assert.equal(server.calls[0].length, 3);
  assert.equal(server.calls[0][2], handler);
  assert.deepEqual(server.calls[0][1]._meta['vendor.key'], { retained: true });
  assert.deepEqual(server.calls[0][1]._meta[TOOL_META_KEY], {
    group: 'Development',
    sourceModule: 'code-tools.mjs',
    capability: 'write',
    privilege: 'user',
  });
  assert.equal(config._meta[TOOL_META_KEY], undefined, 'adapter must not mutate caller config');
});

test('metadata adapter uses explicit default capability for dynamic upstream tools', () => {
  const server = fakeServer();
  const adapter = withToolMetadata(server, {
    group: 'Upstream',
    sourceModule: 'upstreams.mjs',
    defaultCapability: 'network',
  });
  adapter.registerTool('serena__search', {}, async () => ({ content: [] }));
  assert.equal(server.calls[0][1]._meta[TOOL_META_KEY].capability, 'network');
  assert.equal(server.calls[0][1]._meta[TOOL_META_KEY].privilege, 'user');
});

test('privilege metadata is explicit, validated, and defaults to user', () => {
  const server = fakeServer();
  const adapter = withToolMetadata(server, {
    group: 'System Operations',
    sourceModule: 'privileged-helper-client.mjs',
    capabilities: { admin_service_security_descriptor: 'read' },
    privileges: { admin_service_security_descriptor: 'administrator', forged_admin: 'root' },
  });
  adapter.registerTool('admin_service_security_descriptor', {}, async () => {});
  adapter.registerTool('ordinary_tool', {}, async () => {});
  assert.equal(server.calls[0][1]._meta[TOOL_META_KEY].privilege, 'administrator');
  assert.equal(server.calls[1][1]._meta[TOOL_META_KEY].privilege, 'user');
  const registry = buildToolRegistry(server.calls.map(([name, config]) => [name, config, async () => {}]), new Map(), () => 'MEDIUM');
  assert.deepEqual(registry.map(item => item.privilege), ['administrator', 'user']);
});

test('registry includes metadata, base risk and deprecation/upstream flags', () => {
  const definitions = [
    ['edit_block', { _meta: { [TOOL_META_KEY]: { group: 'Development', sourceModule: 'code-tools.mjs', capability: 'write' } } }, async () => {}],
    ['serena__find', { _meta: { [TOOL_META_KEY]: { group: 'Upstream', sourceModule: 'upstreams.mjs', capability: 'network' } } }, async () => {}],
    ['desktop_click', { _meta: { [TOOL_META_KEY]: { group: 'Computer Control', sourceModule: 'index.mjs', capability: 'desktop' } } }, async () => {}],
  ];
  const registry = buildToolRegistry(definitions, new Map(), name => name === 'desktop_click' ? 'MEDIUM' : 'LOW');
  assert.deepEqual(registry.map(({ name, group, capability, privilege, deprecated, upstream, riskLevel }) => ({
    name, group, capability, privilege, deprecated, upstream, riskLevel,
  })), [
    { name: 'edit_block', group: 'Development', capability: 'write', privilege: 'user', deprecated: false, upstream: false, riskLevel: 'LOW' },
    { name: 'serena__find', group: 'Upstream', capability: 'network', privilege: 'user', deprecated: false, upstream: true, riskLevel: 'LOW' },
    { name: 'desktop_click', group: 'Computer Control', capability: 'desktop', privilege: 'user', deprecated: true, upstream: false, riskLevel: 'MEDIUM' },
  ]);
});

test('missing or incomplete metadata falls back to Unclassified and unknown with warning', () => {
  const warnings = [];
  const registry = buildToolRegistry([['unmapped_tool', {}, async () => {}]], new Map(), () => 'MEDIUM', name => warnings.push(name));
  assert.deepEqual(registry[0], {
    name: 'unmapped_tool',
    group: 'Unclassified',
    capability: 'unknown',
    riskLevel: 'MEDIUM',
    deprecated: false,
    upstream: false,
    sourceModule: 'unknown',
    privilege: 'user',
  });
  assert.deepEqual(warnings, ['unmapped_tool']);
});

test('registry verification detects count, duplicate, missing and extra mismatches', () => {
  const definitions = [['a', {}, () => {}], ['b', {}, () => {}]];
  assert.deepEqual(verifyToolRegistry(definitions, [{ name: 'a' }, { name: 'b' }]), {
    ok: true, registeredCount: 2, registryCount: 2, duplicates: [], missing: [], extra: [],
  });
  const invalid = verifyToolRegistry(definitions, [{ name: 'a' }, { name: 'a' }, { name: 'c' }]);
  assert.equal(invalid.ok, false);
  assert.deepEqual(invalid.duplicates, ['a']);
  assert.deepEqual(invalid.missing, ['b']);
  assert.deepEqual(invalid.extra, ['c']);
});

test('startup registry verification detects duplicate names defensively', () => {
  const definitions = [['same', {}, () => {}], ['same', {}, () => {}]];
  const registry = buildToolRegistry(definitions, new Map(), () => 'LOW');
  const verification = verifyToolRegistry(definitions, registry);
  assert.equal(verification.ok, false);
  assert.deepEqual(verification.duplicates, ['same']);
});

test('MCP tools/list exposes grouping metadata through the standard _meta field', async () => {
  const mcpServer = new McpServer({ name: 'registry-test', version: '1.0.0' });
  const client = new Client({ name: 'registry-test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const metadataServer = withToolMetadata(mcpServer, {
    group: 'System Operations',
    sourceModule: 'index.mjs',
    capabilities: { read_file: 'read' },
  });
  metadataServer.registerTool('read_file', {
    description: 'Read fixture',
    inputSchema: z.object({ path: z.string() }),
  }, async () => ({ content: [{ type: 'text', text: 'ok' }] }));

  try {
    await mcpServer.connect(serverTransport);
    await client.connect(clientTransport);
    const result = await client.listTools();
    const tool = result.tools.find(item => item.name === 'read_file');
    assert.ok(tool);
    assert.deepEqual(tool._meta?.[TOOL_META_KEY], {
      group: 'System Operations',
      sourceModule: 'index.mjs',
      capability: 'read',
      privilege: 'user',
    });
  } finally {
    await client.close().catch(() => {});
    await mcpServer.close().catch(() => {});
  }
});
