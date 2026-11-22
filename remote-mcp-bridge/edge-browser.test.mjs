import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('Edge Browser MCP authenticates the extension and routes an action round-trip', async () => {
  process.env.TUNNEL_DASHBOARD_EDGE_PORT = '38472';
  const { registerEdgeBrowserTools } = await import('./edge-browser.mjs');
  const registered = new Map();
  const server = { registerTool(name, config, handler) { registered.set(name, { config, handler }); } };
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'td-edge-browser-'));
  let shutdown;
  try {
    shutdown = await registerEdgeBrowserTools(server, dataRoot);
    const pairingResult = await registered.get('browser_pairing_info').handler({});
    const pairing = JSON.parse(pairingResult.content[0].text);
    const origin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const endpoint = pairing.endpoint;
    const token = pairing.pairingToken;

    const denied = await fetch(endpoint + '/status?token=' + token);
    assert.equal(denied.status, 403);

    const preflight = await fetch(endpoint + '/complete?token=' + token, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' }
    });
    assert.equal(preflight.status, 204);

    const pollPromise = fetch(endpoint + '/poll?token=' + token, { headers: { Origin: origin } }).then(response => response.json());
    const actionPromise = registered.get('browser_list_tabs').handler({});
    const { task } = await pollPromise;
    assert.equal(task.action, 'list_tabs');

    const completion = await fetch(endpoint + '/complete?token=' + token, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: task.id, result: { tabs: [{ id: 7, title: 'Example', url: 'https://example.com' }] } })
    });
    assert.equal(completion.status, 200);
    const actionResult = await actionPromise;
    assert.deepEqual(JSON.parse(actionResult.content[0].text).tabs[0], { id: 7, title: 'Example', url: 'https://example.com' });

    const status = await registered.get('browser_status').handler({});
    assert.match(status.content[0].text, /"connected": true/);
  } finally {
    if (shutdown) await shutdown();
    await fs.rm(dataRoot, { recursive: true, force: true });
  }
});
