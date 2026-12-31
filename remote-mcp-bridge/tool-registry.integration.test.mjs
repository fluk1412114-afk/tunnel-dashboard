import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const bridgeRoot = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(bridgeRoot, '..');

test('Bridge publishes complete Registry metadata through tools/list and catalog', { timeout: 30000 }, async () => {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'td-tool-registry-'));
  const env = {
    ...process.env,
    TUNNEL_DASHBOARD_DATA_DIR: dataRoot,
    TUNNEL_DASHBOARD_PROJECT: projectRoot,
    TUNNEL_DASHBOARD_MEMORY_PROJECT: dataRoot,
    TUNNEL_DASHBOARD_SKIP_HANDOVER: '1',
    TUNNEL_DASHBOARD_SKIP_EDGE_LISTENER: '1',
    TUNNEL_DASHBOARD_CLAUDE_HTTP: '0',
    TUNNEL_DASHBOARD_SERENA_ENABLED: '0',
    TUNNEL_DASHBOARD_ENABLE_DESKTOP_CONTROL: '0',
    TUNNEL_DASHBOARD_SCREEN_STREAM: '0',
    TUNNEL_DASHBOARD_NATIVE_CAPTURE: '0',
  };
  delete env.TD_PRIVILEGED_HELPER_PATH;
  delete env.TD_PRIVILEGED_HELPER_SHA256;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(bridgeRoot, 'index.mjs')],
    cwd: bridgeRoot,
    env,
  });
  const client = new Client({ name: 'tool-registry-integration-test', version: '1.0.0' });

  try {
    await client.connect(transport);
    const listed = await client.listTools();
    assert.ok(listed.tools.length > 0);
    const metadataByName = new Map();
    for (const tool of listed.tools) {
      const metadata = tool._meta?.['com.td.tool'];
      assert.ok(metadata, `missing com.td.tool metadata: ${tool.name}`);
      assert.ok(metadata.group && metadata.sourceModule && metadata.capability, `incomplete metadata: ${tool.name}`);
      assert.notEqual(metadata.group, 'Unclassified', `unexpected fallback group: ${tool.name}`);
      assert.notEqual(metadata.capability, 'unknown', `unexpected fallback capability: ${tool.name}`);
      assert.ok(['user', 'administrator'].includes(metadata.privilege), `invalid privilege metadata: ${tool.name}`);
      metadataByName.set(tool.name, metadata);
    }

    let catalog;
    const catalogPath = path.join(dataRoot, 'bridge-tools.json');
    for (let attempt = 0; attempt < 80; attempt++) {
      try {
        catalog = JSON.parse(await fs.readFile(catalogPath, 'utf8'));
        break;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
    assert.ok(catalog, 'Bridge tool catalog was not published');
    assert.equal(catalog.registry?.groupingHintsEnabled, true);
    assert.equal(catalog.registry?.registeredCount, listed.tools.length);
    assert.equal(catalog.registry?.registryCount, listed.tools.length);
    assert.equal(catalog.tools.length, listed.tools.length);

    for (const item of catalog.tools) {
      const metadata = metadataByName.get(item.name);
      assert.ok(metadata, `catalog contains tool missing from tools/list: ${item.name}`);
      assert.equal(item.group, metadata.group, `group mismatch: ${item.name}`);
      assert.equal(item.capability, metadata.capability, `capability mismatch: ${item.name}`);
      assert.equal(item.privilege, metadata.privilege, `privilege mismatch: ${item.name}`);
      assert.equal(item.sourceModule, metadata.sourceModule, `source mismatch: ${item.name}`);
    }

    const adminTool = listed.tools.find(tool => tool.name === 'admin_service_security_descriptor');
    assert.ok(adminTool, 'privileged diagnostic tool is registered');
    assert.equal(adminTool._meta['com.td.tool'].privilege, 'administrator');
    const adminCall = await client.callTool({ name: 'admin_service_security_descriptor', arguments: { serviceName: 'EventLog' } });
    assert.equal(adminCall.isError, true, 'missing helper integrity configuration must fail closed');
    assert.match(adminCall.content?.[0]?.text || '', /not_packaged/);

    const protectedMutation = await client.callTool({ name: 'task_safety_stop_all', arguments: {} });
    assert.equal(protectedMutation.isError, true);
    assert.match(protectedMutation.content?.[0]?.text || '', /approval_required/);
    assert.match(protectedMutation.content?.[0]?.text || '', /token_missing/);

    const systemInfo = await client.callTool({ name: 'system_info', arguments: {} });
    assert.equal(systemInfo.isError, undefined);
    assert.ok(systemInfo.content?.some(item => item.type === 'text'));
  } finally {
    await client.close().catch(() => {});
    await fs.rm(dataRoot, { recursive: true, force: true }).catch(() => {});
  }
});
