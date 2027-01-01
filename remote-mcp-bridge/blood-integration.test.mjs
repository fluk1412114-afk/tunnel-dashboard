import test from 'node:test';
import assert from 'node:assert/strict';
import * as z from 'zod/v4';
import { registerComputerTools } from './computer-tools.mjs';

const schema = new Proxy({}, { get: () => () => schema });

function setup(bloodApiPromise) {
  const calls = [];
  const desktopAction = async (action, options) => {
    calls.push({ action, options });
    if (action === 'ScreenInfo') return JSON.stringify({ x: 0, y: 0, width: 1920, height: 1080 });
    return `LEGACY_${action}`;
  };
  const handlers = new Map();
  registerComputerTools({
    server: { registerTool: (name, config, handler) => handlers.set(name, handler) },
    z,
    desktopAction,
    fs: { rm: async () => {} },
    captureJpeg: async () => Buffer.from("frame"),
    os: { tmpdir: () => 'C:\\Temp' },
    enabled: true,
    control: {
      status: () => ({ owner: 'AI', generation: 1, changedAt: null, reason: 'session started', lastUserInputAt: null, sessionActive: true, guardActive: true }),
      ensureAiAllowed: () => {},
      setSessionActive: () => {},
      takeControl: () => ({}),
      returnControl: () => ({}),
      emergencyStop: () => ({})
    },
    bloodApi: bloodApiPromise
  });
  return { handlers, calls };
}

const text = result => {
  const raw = result.content[0].text;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && ("output" in parsed || "status" in parsed)) return parsed;
    return { output: raw, source: "plain" };
  } catch { return { output: raw, source: "plain" }; }
};

const bloodEnabled = run => ({ enabled: true, run });
const bloodDown = { enabled: false, error: 'worker not ready' };

test('computer_click uses the verified legacy pointer path', async () => {
  const { handlers, calls } = setup(Promise.resolve(bloodEnabled(async (action, options) => {
    calls.push({ action, options, via: 'blood' });
    return 'CLICK_OK';
  })));
  await handlers.get('computer_start')({});
  const result = text(await handlers.get('computer_click')({ x: 10, y: 20, button: 'left' }));
  assert.ok(result.output);
  assert.equal(result.output, 'LEGACY_Click');
  assert.equal(calls.some(c => c.via === 'blood' && c.action === 'Click'), false);
  assert.equal(calls.some(c => c.action === 'Click' && !c.via), true);
});

test('computer_move uses the verified legacy pointer path', async () => {
  const { handlers, calls } = setup(Promise.resolve(bloodEnabled(async action => { calls.push({ action }); return 'MOVE_OK'; })));
  await handlers.get('computer_start')({});
  const result = text(await handlers.get('computer_move')({ x: 5, y: 6, coordinateSpace: 'physical' }));
  assert.equal(result.output, 'LEGACY_Move');
  assert.equal(calls.some(c => c.action === 'Move' && !c.via), true);
});

test('when Blood fails the action falls back to legacy and still succeeds', async () => {
  const { handlers, calls } = setup(Promise.resolve(bloodEnabled(async () => { throw new Error('worker died'); })));
  await handlers.get('computer_start')({});
  const result = text(await handlers.get('computer_keypress')({ keys: '{ENTER}' }));
  assert.ok(result.output);
  assert.ok(result.output.startsWith('LEGACY_KeyPress'));
  assert.equal(calls.filter(c => c.action === 'KeyPress').length, 1, 'legacy should execute once');
});

test('when Blood is unavailable the tool uses legacy', async () => {
  const { handlers, calls } = setup(Promise.resolve(bloodDown));
  await handlers.get('computer_start')({});
  const result = text(await handlers.get('computer_click')({ x: 3, y: 4, button: 'right' }));
  assert.equal(result.output, 'LEGACY_Click');
  assert.equal(calls.filter(c => c.action === 'Click').length, 1);
});

test('computer_keypress uses Blood by default', async () => {
  const { handlers, calls } = setup(Promise.resolve(bloodEnabled(async action => { calls.push({ action }); return 'KEY_OK'; })));
  await handlers.get('computer_start')({});
  const result = text(await handlers.get('computer_keypress')({ keys: '{ENTER}' }));
  assert.equal(result.output, 'KEY_OK');
  assert.equal(calls.some(c => c.action === 'KeyPress'), true);
});

test('computer_type uses Blood by default', async () => {
  const { handlers, calls } = setup(Promise.resolve(bloodEnabled(async action => { calls.push({ action }); return 'TYPE_DISPATCHED'; })));
  await handlers.get('computer_start')({});
  const result = text(await handlers.get('computer_type')({ text: 'hello' }));
  assert.equal(result.output, 'TYPE_DISPATCHED');
  assert.equal(calls.some(c => c.action === 'TypeText'), true);
});

test('computer_scroll uses the verified legacy pointer path', async () => {
  const { handlers, calls } = setup(Promise.resolve(bloodEnabled(async action => { calls.push({ action }); return 'SCROLL_OK'; })));
  await handlers.get('computer_start')({});
  const result = text(await handlers.get('computer_scroll')({ x: 10, y: 20, delta: 1, coordinateSpace: 'physical' }));
  assert.equal(result.output, 'LEGACY_Scroll');
  assert.equal(calls.some(c => c.action === 'Scroll' && !c.via), true);
});

test('fallback to legacy is reported in the result payload', async () => {
  const { handlers } = setup(Promise.resolve(bloodEnabled(async () => { throw new Error('worker died'); })));
  await handlers.get('computer_start')({});
  const result = text(await handlers.get('computer_keypress')({ keys: '{ENTER}', feedback: true }));
  assert.equal(result.output, 'LEGACY_KeyPress');
  assert.equal(result.source, 'legacy');
  assert.ok(String(result.bloodError).includes('worker died'));
});


test("production wiring keeps pointer actions on the verified legacy path", async () => {
  const { handlers, calls } = setup(Promise.resolve(bloodEnabled(async action => { calls.push({ action }); return 'BLOOD_OK'; })));
  await handlers.get('computer_start')({});
  const result = text(await handlers.get('computer_click')({ x: 1, y: 2, button: 'left' }));
  assert.equal(result.output, 'LEGACY_Click');
  assert.equal(calls.some(c => c.action === 'Click'), true);
});

test("null bloodApi falls back to legacy without throwing", async () => {
  const { handlers, calls } = setup(null);
  await handlers.get('computer_start')({});
  const result = text(await handlers.get('computer_click')({ x: 4, y: 5, button: 'left' }));
  assert.ok(result.output.startsWith('LEGACY_Click'));
  assert.equal(calls.filter(c => c.action === 'Click').length, 1);
});
test('computer_blood_status reports ready after a Blood action and unavailable after fallback', async () => {
  const ready = setup(Promise.resolve(bloodEnabled(async () => 'KEY_OK')));
  await ready.handlers.get('computer_start')({});
  await ready.handlers.get('computer_keypress')({ keys: '{ENTER}' });
  assert.equal(JSON.parse((await ready.handlers.get('computer_blood_status')({})).content[0].text).status, 'ready');

  const down = setup(Promise.resolve(bloodDown));
  await down.handlers.get('computer_start')({});
  await down.handlers.get('computer_keypress')({ keys: '{ENTER}' });
  assert.equal(JSON.parse((await down.handlers.get('computer_blood_status')({})).content[0].text).status, 'unavailable');
});

test('computer_blood_status reports the live worker state before any action runs', async () => {
  const ready = setup(Promise.resolve({ enabled: true, run: async () => 'OK', ping: async () => ({}) }));
  const readyStatus = JSON.parse((await ready.handlers.get('computer_blood_status')({})).content[0].text);
  assert.equal(readyStatus.status, 'ready');
  assert.equal(readyStatus.worker, 'running');

  const down = setup(Promise.resolve({ enabled: false, error: 'worker not ready' }));
  const downStatus = JSON.parse((await down.handlers.get('computer_blood_status')({})).content[0].text);
  assert.equal(downStatus.status, 'unavailable');
  assert.equal(downStatus.worker, 'worker not ready');

  const silent = setup(Promise.resolve({ enabled: true, run: async () => 'OK', ping: async () => { throw new Error('Blood control IPC timeout'); } }));
  const silentStatus = JSON.parse((await silent.handlers.get('computer_blood_status')({})).content[0].text);
  assert.equal(silentStatus.status, 'unavailable');
  assert.match(silentStatus.worker, /timeout/i);
});

test("bloodApi provider function is re-invoked so a worker can start after handover", async () => {
  let calls = 0;
  const { handlers, calls: actions } = setup(async () => (++calls === 1
    ? { enabled: false, error: 'worker not ready' }
    : bloodEnabled(async action => { actions.push({ action }); return 'BLOOD_OK'; })));
  await handlers.get('computer_start')({});
  const first = text(await handlers.get('computer_keypress')({ keys: '{ENTER}' }));
  assert.ok(first.output.startsWith('LEGACY_KeyPress'));
  const second = text(await handlers.get('computer_keypress')({ keys: '{ENTER}' }));
  assert.equal(second.output, 'BLOOD_OK');
  assert.equal(calls, 2);
});
