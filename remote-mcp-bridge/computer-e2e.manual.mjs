import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const client = new Client({ name: 'td-computer-e2e-safe', version: '1.0.0' });
const bridgeEnv = {
  ...process.env,
  TUNNEL_DASHBOARD_DATA_DIR: path.join(os.tmpdir(), 'td-computer-e2e-safe-' + process.pid),
  TUNNEL_DASHBOARD_BRIDGE_STATUS_FILE: '',
  TUNNEL_DASHBOARD_STARTUP_ID: '',
  TUNNEL_DASHBOARD_SKIP_HANDOVER: '1',
  TUNNEL_DASHBOARD_SKIP_EDGE_LISTENER: '1',
  TUNNEL_DASHBOARD_CLAUDE_HTTP: '0',
  TUNNEL_DASHBOARD_CONTROL_INPUT_GUARD: '0'
};
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'index.mjs')], cwd: root, env: bridgeEnv });
const call = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(name + ': ' + (result.content || []).map(x => x.text || '').join(' '));
  return result;
};
try {
  await client.connect(transport);
  const tools = await client.listTools();
  for (const name of ['computer_start', 'computer_get_windows', 'computer_sequence', 'computer_stop']) {
    assert.ok(tools.tools.some(tool => tool.name === name), 'Missing Computer Use tool: ' + name);
  }
  await call('computer_start');
  const windows = JSON.parse((await call('computer_get_windows')).content[0].text);
  const edge = windows.find(w => /^(msedge|chrome)$/i.test(String(w.processName || '')) && String(w.title || '').trim());
  assert.ok(edge, 'No visible Edge/Chrome window found.');
  const result = await call('computer_sequence', {
    actions: [
      { action: 'focus', processId: edge.processId },
      { action: 'wait', ms: 250 },
      { action: 'keypress', keys: '^l' },
      { action: 'type', text: 'https://example.invalid/td-computer-control-probe' },
      { action: 'wait', ms: 150 },
      { action: 'keypress', keys: '^a' },
      { action: 'keypress', keys: '{BACKSPACE}' },
      { action: 'keypress', keys: '{ESC}' },
      { action: 'click', x: 1450, y: 450 },
      { action: 'scroll', x: 180, y: 500, delta: -1 },
      { action: 'scroll', x: 180, y: 500, delta: 1 },
      { action: 'wait', ms: 250 }
    ],
    feedback: true
  });
  const report = JSON.parse(result.content[0].text);
  assert.equal(report.status, 'success');
  assert.equal(report.completed, 12);
  const focus = JSON.parse(report.actions[0].output);
  assert.equal(focus.focused, true);
  assert.equal(focus.maximized, true, 'Target browser window was not confirmed maximized.');
  assert.equal(focus.processId, edge.processId);
  assert.equal(report.actions[3].output, 'TYPE_DISPATCHED', 'Address-bar typing was not dispatched.');
  assert.equal(report.actions[8].output, 'CLICK_OK', 'Click was not dispatched.');
  assert.equal(report.actions[9].output, 'SCROLL_OK', 'Scroll down was not dispatched.');
  assert.equal(report.actions[10].output, 'SCROLL_OK', 'Scroll restoration was not dispatched.');
  const windowsAfter = JSON.parse((await call('computer_get_windows')).content[0].text);
  const edgeAfter = windowsAfter.find(w => w.processId === edge.processId);
  assert.ok(edgeAfter, 'Target browser window disappeared.');
  assert.equal(edgeAfter.title, edge.title, 'Browser title changed; the E2E may have navigated unexpectedly.');
  const screenshot = result.content.find(item => item.type === 'image');
  assert.ok(screenshot?.data, 'Computer Control did not return a post-action screenshot.');
  console.log(JSON.stringify({
    status: 'PASS',
    target: { processId: edge.processId, processName: edge.processName, title: focus.title },
    focused: focus.focused,
    maximized: focus.maximized,
    sequenceActions: report.actions.map(action => action.action),
    actionOutputs: report.actions.map(action => action.output),
    visualFeedback: { changed: report.changed, frameBytes: report.frameBytes, imageReturned: true },
    sideEffects: 'No navigation, typing, clicks, or message submissions.'
  }, null, 2));
} finally {
  try { await call('computer_stop'); } catch {}
  await client.close().catch(() => {});
}
