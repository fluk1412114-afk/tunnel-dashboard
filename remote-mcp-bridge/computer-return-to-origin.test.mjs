import assert from 'node:assert/strict';
import test from 'node:test';
import { registerComputerTools } from './computer-tools.mjs';

const schema = new Proxy({}, { get: () => () => schema });
const z = { object: () => schema, boolean: () => schema, number: () => schema, string: () => schema, array: () => schema, enum: () => schema, literal: () => schema, discriminatedUnion: () => schema };

function setup({ foreground = { windowHandle: '123456', processId: 4321, title: 'Claude' }, owner = 'AI', screenStream = null } = {}) {
  const handlers = new Map();
  const calls = [];
  let currentOwner = owner;
  const server = { registerTool: (name, config, handler) => handlers.set(name, handler) };
  const control = {
    status: () => ({ owner: currentOwner }),
    ensureAiAllowed: () => { if (currentOwner === 'USER') throw new Error('user owns desktop'); },
    setSessionActive: value => calls.push(['session', value]),
    takeControl: () => {},
    returnControl: () => ({}),
    emergencyStop: () => {}
  };
  registerComputerTools({
    server, z, control, fs: {}, os: { tmpdir: () => 'C:\\Temp' },
    screenStream: screenStream || { start: options => { calls.push(['stream-start', options]); return { fps: options.fps }; }, latest: () => ({ frame: Buffer.from('fresh-frame'), capturedAt: new Date().toISOString(), ageMs: 12 }), refresh: async () => null, stop: async () => { calls.push(['stream-stop']); return {}; } },
    desktopAction: async (action, options) => {
      calls.push([action, options]);
      if (action === 'GetForegroundWindow') {
        if (!foreground) throw new Error('No foreground window');
        return JSON.stringify(foreground);
      }
      if (action === 'MaximizeWindow') return JSON.stringify({ focused: true, maximized: true, processId: options.processId, title: options.title });
      if (action === 'RestoreWindow') return JSON.stringify({ focused: true, processId: options.processId, title: options.title });
      if (action === 'OverlayClear') return 'OVERLAY_CLEARED';
      throw new Error('Unexpected action ' + action);
    }
  });
  return { handlers, calls, setOwner: value => { currentOwner = value; } };
}

test('computer_start maximizes the foreground Edge window before perception starts', async () => {
  const app = setup({ foreground: { windowHandle: '987654', processId: 1234, processName: 'msedge', title: 'Example - Microsoft Edge' } });
  const started = JSON.parse((await app.handlers.get('computer_start')()).content[0].text);
  assert.deepEqual(started.browserWindow, { detected: true, maximized: true, processId: 1234, title: 'Example - Microsoft Edge' });
  assert.deepEqual(app.calls.find(([name]) => name === 'MaximizeWindow'), ['MaximizeWindow', { windowHandle: '987654', processId: 1234, processName: 'msedge', title: 'Example - Microsoft Edge' }]);
  assert.ok(app.calls.findIndex(([name]) => name === 'MaximizeWindow') < app.calls.findIndex(([name]) => name === 'stream-start'));
});
test('computer_stop restores the exact window captured at computer_start', async () => {
  const app = setup();
  const started = JSON.parse((await app.handlers.get('computer_start')()).content[0].text);
  assert.equal(started.returnToOrigin, true);
  assert.deepEqual(started.visualPerception, { active: true, fps: 8, background: true });
  assert.deepEqual(app.calls.find(([name]) => name === 'stream-start'), ['stream-start', { fps: 8, quality: 55, maxWidth: 1280, background: true }]);
  const stopped = JSON.parse((await app.handlers.get('computer_stop')()).content[0].text);
  assert.equal(stopped.returnToOrigin.restored, true);
  assert.equal(stopped.overlayCleared, true);
  assert.deepEqual(app.calls.filter(([name]) => name === 'RestoreWindow')[0], ['RestoreWindow', { windowHandle: '123456', processId: 4321, title: 'Claude' }]);
  assert.ok(app.calls.findIndex(([name]) => name === 'stream-stop') < app.calls.findIndex(([name]) => name === 'OverlayClear'));
  assert.ok(app.calls.findIndex(([name]) => name === 'OverlayClear') < app.calls.findIndex(([name]) => name === 'RestoreWindow'));
});

test('computer_start and stop remain usable when no origin window can be captured', async () => {
  const app = setup({ foreground: null });
  const started = JSON.parse((await app.handlers.get('computer_start')()).content[0].text);
  assert.equal(started.returnToOrigin, false);
  const stopped = JSON.parse((await app.handlers.get('computer_stop')()).content[0].text);
  assert.equal(stopped.returnToOrigin.attempted, false);
  assert.equal(app.calls.some(([name]) => name === 'RestoreWindow'), false);
});

test('computer_stop does not steal focus after the user takes desktop control', async () => {
  const app = setup();
  await app.handlers.get('computer_start')();
  app.setOwner('USER');
  const stopped = JSON.parse((await app.handlers.get('computer_stop')()).content[0].text);
  assert.equal(stopped.returnToOrigin.skipped, 'user_owns_desktop');
  assert.equal(stopped.overlayCleared, false);
  assert.equal(app.calls.some(([name]) => name === 'OverlayClear'), false);
  assert.equal(app.calls.some(([name]) => name === 'RestoreWindow'), false);
});

test('computer_latest_frame returns the cached background image without opening a stream client', async () => {
  const app = setup();
  await app.handlers.get('computer_start')();
  const result = await app.handlers.get('computer_latest_frame')({ maxAgeMs: 750 });
  assert.equal(result.content[0].type, 'text');
  assert.equal(JSON.parse(result.content[0].text).status, 'success');
  assert.equal(result.content[1].type, 'image');
  assert.equal(result.content[1].mimeType, 'image/jpeg');
});

test('computer_latest_frame refreshes a stale cached frame before returning it', async () => {
  let refreshed = false;
  const app = setup({ screenStream: {
    start: options => ({ fps: options.fps }),
    latest: () => ({ frame: Buffer.from('stale-frame'), capturedAt: new Date(Date.now() - 2000).toISOString(), ageMs: 2000 }),
    refresh: async () => { refreshed = true; return { frame: Buffer.from('fresh-frame'), capturedAt: new Date().toISOString(), ageMs: 5 }; },
    stop: async () => ({})
  } });
  await app.handlers.get('computer_start')();
  const result = await app.handlers.get('computer_latest_frame')({ maxAgeMs: 750 });
  assert.equal(refreshed, true);
  assert.equal(JSON.parse(result.content[0].text).status, 'success');
  assert.equal(Buffer.from(result.content[1].data, 'base64').toString(), 'fresh-frame');
});