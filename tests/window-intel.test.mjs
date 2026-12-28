/**
 * Phase 4 — App & Window Intelligence tests
 * Covers: multiple windows, focus by pid (not title), restore, emergency stop,
 * window not found / disappears.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { z } from '../remote-mcp-bridge/node_modules/zod/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const toFileUrl = (p) => 'file:///' + String(p).replace(/\\/g, '/');
const CT = toFileUrl(path.join(ROOT, 'remote-mcp-bridge', 'computer-tools.mjs'));
const { registerComputerTools } = await import(CT);

function makeMockServer() {
  const tools = new Map();
  return {
    registerTool(name, schema, handler) { tools.set(name, { schema, handler }); },
    tools,
    async call(name, args) {
      const t = this.tools.get(name);
      if (!t) throw new Error('tool not registered: ' + name);
      return t.handler(args);
    }
  };
}

const windows9 = [
  [101, 1001, 'notepad.exe', 'Untitled - Notepad', 0, 0, 800, 600, 'normal'],
  [102, 1002, 'msedge.exe', 'Edge - Home', 800, 0, 1120, 1080, 'maximized'],
  [103, 1003, 'calc.exe', 'Calculator', 0, 700, 300, 400, 'minimized']
];

async function buildBridge(desktopActionImpl) {
  const controlApi = {
    ensureAiAllowed: async () => {},
    setSessionActive: () => {},
    status: () => ({ owner: 'AI', generation: 1 }),
    captureToken: () => ({ generation: 1 }),
    emergencyStop: async () => {}
  };
  const screenStream = { start: async () => ({ fps: 8 }) };
  const server = makeMockServer();
  registerComputerTools({
    server, z,
    desktopAction: desktopActionImpl,
    fs: await import('node:fs/promises'),
    os: await import('node:os'),
    control: controlApi,
    screenStream,
    captureJpeg: async () => Buffer.from('fake-jpeg')
  });
  return server;
}

test('computer_get_windows normalizes 9-element arrays into window objects', async () => {
  const server = await buildBridge(async (action) => {
    if (action === 'GetForegroundWindow') return JSON.stringify([101, 1001, 'Untitled - Notepad']);
    if (action === 'GetWindows') return JSON.stringify(windows9);
    return 'null';
  });
  await server.call('computer_start', {});
  const res = await server.call('computer_get_windows', {});
  const text = res.content[0].text;
  const data = JSON.parse(text);
  assert.ok(Array.isArray(data), 'computer_get_windows returns an array');
  assert.equal(data.length, 3);
  const w = data[0];
  assert.equal(w.windowHandle, '101');
  assert.equal(w.processId, 1001);
  assert.equal(w.processName, 'notepad.exe');
  assert.equal(w.title, 'Untitled - Notepad');
  assert.deepEqual(w.bounds, { left: 0, top: 0, width: 800, height: 600 });
  assert.equal(w.state, 'normal');
});

test('computer_get_windows accepts legacy 3-element arrays', async () => {
  const legacy = [[1001, 'notepad.exe', 'Untitled']];
  const server = await buildBridge(async (action) => {
    if (action === 'GetForegroundWindow') return JSON.stringify([101, 1001, 'Untitled - Notepad']);
    if (action === 'GetWindows') return JSON.stringify(legacy);
    return 'null';
  });
  await server.call('computer_start', {});
  const res = await server.call('computer_get_windows', {});
  const data = JSON.parse(res.content[0].text);
  assert.equal(data[0].processId, 1001);
  assert.equal(data[0].processName, 'notepad.exe');
  assert.ok(!('bounds' in data[0]));
});

test('computer_focus_verify verifies by pid, not title (wrong pid => unverified)', async () => {
  const server = await buildBridge(async (action) => {
    if (action === 'GetForegroundWindow') return JSON.stringify({ processId: 9999, windowHandle: 5 });
    if (action === 'FocusWindow') return JSON.stringify({ ok: true });
    if (action === 'GetWindows') return JSON.stringify(windows9);
    return 'null';
  });
  await server.call('computer_start', {});
  const res = await server.call('computer_focus_verify', { processId: 1001 });
  const data = JSON.parse(res.content[0].text);
  assert.equal(data.ok, true);
  assert.equal(data.verification.pidMatch, false);
  assert.equal(data.verification.outcome, 'success_unverified');
});

test('computer_focus_verify verified when foreground pid matches', async () => {
  const server = await buildBridge(async (action) => {
    if (action === 'GetForegroundWindow') return JSON.stringify({ processId: 1001, windowHandle: 101 });
    if (action === 'FocusWindow') return JSON.stringify({ ok: true });
    if (action === 'GetWindows') return JSON.stringify(windows9);
    return 'null';
  });
  await server.call('computer_start', {});
  const res = await server.call('computer_focus_verify', { processId: 1001 });
  const data = JSON.parse(res.content[0].text);
  assert.equal(data.verification.pidMatch, true);
  assert.equal(data.verification.outcome, 'success_verified');
});

test('computer_window_info not found => found false', async () => {
  const server = await buildBridge(async (action) => {
    if (action === 'GetForegroundWindow') return JSON.stringify({ processId: 1001 });
    if (action === 'GetWindows') return JSON.stringify(windows9);
    return 'null';
  });
  await server.call('computer_start', {});
  const res = await server.call('computer_window_info', { processId: 5555 });
  const data = JSON.parse(res.content[0].text);
  assert.equal(data.found, false);
  assert.equal(data.processId, 5555);
});

test('computer_context merges worker-shaped sources and verifies a target point', async () => {
  const server = await buildBridge(async (action) => {
    if (action === 'ScreenInfo') return JSON.stringify({ x: 0, y: 0, width: 1920, height: 1080, monitorCount: 1 });
    if (action === 'GetForegroundWindow') return JSON.stringify({ windowHandle: '101', processId: 1001, processName: 'notepad.exe', title: 'Untitled - Notepad' });
    if (action === 'AccessibilityTree') return JSON.stringify({ nodes: [{ name: 'Save', automationId: 'btnSave', controlType: 'Button', bounds: { x: 10, y: 10, width: 80, height: 30 } }] });
    return 'null';
  });
  await server.call('computer_start', {});
  const res = await server.call('computer_context', { selector: { automationId: 'btnSave' }, target: { x: 20, y: 20, expectedWindowHandle: '101' } });
  const data = JSON.parse(res.content[0].text);
  assert.equal(data.hasUia, true);
  assert.equal(data.uiaElements.length, 1);
  assert.equal(data.elementMatch.element.automationId, 'btnSave');
  assert.equal(data.targetCheck.ok, true);
  assert.deepEqual(data.targetCheck.warnings, []);
});

test('computer_context flags foreground change and out-of-bounds target', async () => {
  const server = await buildBridge(async (action) => {
    if (action === 'ScreenInfo') return JSON.stringify({ x: 0, y: 0, width: 1920, height: 1080, monitorCount: 1 });
    if (action === 'GetForegroundWindow') return JSON.stringify({ windowHandle: '202', processId: 2002 });
    if (action === 'AccessibilityTree') return JSON.stringify({ nodes: [] });
    return 'null';
  });
  await server.call('computer_start', {});
  const res = await server.call('computer_context', { target: { x: 5000, y: 20, expectedWindowHandle: '101' } });
  const data = JSON.parse(res.content[0].text);
  assert.equal(data.targetCheck.ok, false);
  assert.ok(data.targetCheck.warnings.some(w => /outside screen bounds/i.test(w)));
});

test('computer_restore_window resolves windowHandle and verifies pid', async () => {
  let restoreOptions = null;
  const server = await buildBridge(async (action, options) => {
    if (action === 'GetWindows') return JSON.stringify(windows9);
    if (action === 'RestoreWindow') { restoreOptions = options; return JSON.stringify({ restored: true, focused: true }); }
    if (action === 'GetForegroundWindow') return JSON.stringify({ processId: 1003, windowHandle: '103' });
    return 'null';
  });
  await server.call('computer_start', {});
  const res = await server.call('computer_restore_window', { processId: 1003 });
  const data = JSON.parse(res.content[0].text);
  assert.equal(restoreOptions.windowHandle, '103');
  assert.equal(restoreOptions.processId, 1003);
  assert.equal(data.verification.pidMatch, true);
  assert.equal(data.verification.outcome, 'success_verified');
});

test('computer_restore_window reports failure when the window disappeared', async () => {
  const server = await buildBridge(async (action) => {
    if (action === 'GetWindows') return JSON.stringify(windows9);
    return 'null';
  });
  await server.call('computer_start', {});
  const res = await server.call('computer_restore_window', { processId: 4242 });
  const data = JSON.parse(res.content[0].text);
  assert.equal(data.ok, false);
  assert.equal(data.outcome, 'failed');
});

test('computer_emergency_stop ends session and takes control', async () => {
  const server = await buildBridge(async () => 'null');
  await server.call('computer_start', {});
  const res = await server.call('computer_emergency_stop', { reason: 'user_take_control' });
  const data = JSON.parse(res.content[0].text);
  assert.equal(data.stopped, true);
  assert.equal(data.sessionActive, false);
  assert.ok(typeof data.owner === 'string');
});
