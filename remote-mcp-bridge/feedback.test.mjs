import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import * as z from 'zod/v4';
import { registerComputerTools } from './computer-tools.mjs';
import { getScreenshotGeometry, screenshotToPhysicalPoint } from './desktop-coordinates.mjs';

const tools = new Map();
const server = { registerTool(name, config, handler) { tools.set(name, handler); } };
let frame = Buffer.from('frame-a');
let actionBehavior = async () => 'CLICK_OK';
const desktopAction = async (action, options) => action === 'ScreenInfo' ? JSON.stringify({ x: 0, y: 0, width: 1920, height: 1080 }) : actionBehavior(action, options);
const captureJpeg = async () => frame;
registerComputerTools({ server, z, desktopAction, fs, os, enabled: true, captureJpeg });

const call = async (name, args = {}) => tools.get(name)(args);
const text = result => JSON.parse(result.content[0].text);

// Session gate.
assert.equal((await call('computer_observe')).isError, true);
await call('computer_start');

// Observe reports change against the previous hash.
const first = await call('computer_observe', { includeImage: true });
assert.equal(text(first).status, 'success');
assert.equal(text(first).changed, null);
assert.equal(first.content[1].mimeType, 'image/jpeg');
assert.equal(text(await call('computer_observe')).changed, false);
frame = Buffer.from('frame-b');
assert.equal(text(await call('computer_observe')).changed, true);

// wait_change times out when the frame does not change.
frame = Buffer.from('frame-c');
await call('computer_observe', { includeImage: false });
const timedOut = text(await call('computer_wait_change', { timeoutMs: 250, includeImage: false }));
assert.equal(timedOut.status, 'timeout');
assert.equal(timedOut.changed, false);
assert.ok(timedOut.elapsedMs >= 250);

// wait_change succeeds as soon as the frame changes.
setTimeout(() => { frame = Buffer.from('frame-d'); }, 150);
const changed = await call('computer_wait_change', { timeoutMs: 3000, includeImage: true });
assert.equal(text(changed).status, 'success');
assert.equal(text(changed).changed, true);
assert.notEqual(text(changed).hash, timedOut.baselineHash);
assert.equal(changed.content[1].mimeType, 'image/jpeg');

// Bounded live watch consumes the persistent background cache and returns changed frames in one MCP response.
let watchFrame = 0;
const watchTools = new Map();
const watchStream = {
  start: () => ({ active: true, background: true, fps: 8 }),
  stop: () => ({ active: false }),
  snapshot: () => ({ active: true, background: true }),
  latest: () => ({ frame: Buffer.from('watch-' + (++watchFrame)), capturedAt: new Date(Date.now() + watchFrame).toISOString(), ageMs: 0 }),
  refresh: async () => null
};
registerComputerTools({ server: { registerTool(name, config, handler) { watchTools.set(name, handler); } }, z, desktopAction, fs, os, enabled: true, captureJpeg, screenStream: watchStream });
const watchCall = async (name, args = {}) => watchTools.get(name)(args);
await watchCall('computer_start');
const watched = await watchCall('computer_watch', { durationMs: 500, intervalMs: 66, maxFrames: 3 });
assert.equal(text(watched).status, 'success');
assert.equal(text(watched).source, 'persistent_background_screen_stream');
assert.equal(text(watched).framesCaptured, 3);
assert.equal(watched.content.filter(item => item.type === 'image').length, 3);
assert.equal(text(await watchCall('computer_stream_status')).background, true);
await watchCall('computer_stop');

// User takeover interrupts a live watch and preserves any frames already received.
let watchAllowed = true;
const interruptedWatchTools = new Map();
const interruptedWatchStream = { ...watchStream, latest: () => ({ frame: Buffer.from('interrupt-' + Date.now()), capturedAt: new Date().toISOString(), ageMs: 0 }) };
const watchControl = {
  status: () => ({ owner: watchAllowed ? 'AI' : 'USER', sessionActive: true }),
  setSessionActive: () => {},
  ensureAiAllowed: () => { if (!watchAllowed) throw new Error('User has taken control of the desktop.'); },
  takeControl: () => ({ owner: 'USER' }), returnControl: () => ({ owner: 'AI' }), emergencyStop: () => ({ owner: 'USER' })
};
registerComputerTools({ server: { registerTool(name, config, handler) { interruptedWatchTools.set(name, handler); } }, z, desktopAction, fs, os, enabled: true, captureJpeg, screenStream: interruptedWatchStream, control: watchControl });
const interruptedWatchCall = async (name, args = {}) => interruptedWatchTools.get(name)(args);
await interruptedWatchCall('computer_start');
setTimeout(() => { watchAllowed = false; }, 100);
const interruptedWatch = await interruptedWatchCall('computer_watch', { durationMs: 1200, intervalMs: 66, maxFrames: 12 });
assert.equal(text(interruptedWatch).status, 'cancelled');
assert.ok(text(interruptedWatch).framesCaptured >= 1);
assert.equal(interruptedWatch.content.filter(item => item.type === 'image').length, text(interruptedWatch).framesCaptured);
watchAllowed = true;

// Action feedback reports changed pixels.
let captures = 0;
const originalCapture = captureJpeg;
let sequence = [Buffer.from('before'), Buffer.from('after')];
const registerAgain = new Map();
registerComputerTools({ server: { registerTool(name, config, handler) { registerAgain.set(name, handler); } }, z, desktopAction, fs, os, enabled: true, captureJpeg: async () => sequence[Math.min(captures++, sequence.length - 1)] });
const fbCall = async (name, args = {}) => registerAgain.get(name)(args);
await fbCall('computer_start');
const clickFb = text(await fbCall('computer_click', { x: 1, y: 2, feedback: true }));
assert.equal(clickFb.status, 'success');
assert.equal(clickFb.changed, true);
assert.equal(clickFb.verification.status, 'visual_change_detected');
assert.equal(clickFb.verification.semantic, false);
assert.equal(clickFb.actionMs >= 0, true);
let mappedClick = null;
actionBehavior = async (action, options) => { mappedClick = { action, options }; return 'CLICK_OK'; };
await fbCall('computer_click', { x: 824, y: 464, coordinateSpace: 'screenshot', button: 'left' });
assert.deepEqual(mappedClick, { action: 'Click', options: { x: 960, y: 541, button: 'left' } });
const clickResult = await fbCall('computer_click', { x: 1, y: 2, feedback: true });
assert.equal(clickResult.content[1]?.mimeType, 'image/jpeg');

// A successful dispatch with no frame difference is not reported as visually verified.
captures = 0;
sequence = [Buffer.from('same'), Buffer.from('same')];
const unchanged = await fbCall('computer_click', { x: 1, y: 2, feedback: true });
assert.equal(text(unchanged).changed, false);
assert.equal(text(unchanged).verification.status, 'no_visual_change');

// Worker timeout and failure map to timeout/failed statuses, with ambiguous timeout outcome exposed.

actionBehavior = async () => { throw new Error('Desktop action timed out after 15000 ms; the worker was stopped and will restart on the next request.'); };
const timeoutFb = await fbCall('computer_click', { x: 1, y: 2, feedback: true });
assert.equal(timeoutFb.isError, true);
assert.equal(text(timeoutFb).status, 'timeout');
assert.equal(text(timeoutFb).outcome, 'unknown');
actionBehavior = async () => { throw new Error('Process not found'); };
const failedFb = await fbCall('computer_click', { x: 1, y: 2, feedback: true });
assert.equal(failedFb.isError, true);
assert.equal(text(failedFb).status, 'failed');
const statusInfo = text(await fbCall('computer_feedback_status'));
assert.equal(statusInfo.lastAction.action, 'computer_click');
assert.equal(statusInfo.lastAction.status, 'failed');

// Default (feedback=false) keeps the plain-text output and reports the legacy fallback path.
actionBehavior = async () => 'CLICK_OK';
assert.equal((await fbCall('computer_click', { x: 1, y: 2 })).content[0].text, 'CLICK_OK [source: legacy]');

// A compound sequence keeps focus and all input actions inside one MCP call.
const sequenceActions = [];
actionBehavior = async (action, options) => {
  sequenceActions.push({ action, options });
  return action === 'FocusWindow' ? JSON.stringify({ focused: true, maximized: true, processId: options.processId }) : action + '_OK';
};
const sequenceResult = text(await fbCall('computer_sequence', { coordinateSpace: 'screenshot', actions: [
  { action: 'focus', processId: 1234 },
  { action: 'keypress', keys: '^t' },
  { action: 'type', text: 'https://chatgpt.com' },
  { action: 'scroll', x: 100, y: 200, delta: -1 },
  { action: 'wait', ms: 5 }
], feedback: false }));
assert.equal(sequenceResult.status, 'success');
assert.equal(sequenceResult.completed, 5);
assert.deepEqual(sequenceActions.map(item => item.action), ['FocusWindow', 'KeyPress', 'TypeText', 'Scroll']);
assert.equal(sequenceActions[3].options.delta, -1);
assert.equal(sequenceActions[3].options.x, 117);
assert.equal(sequenceActions[3].options.y, 233);
assert.equal(sequenceActions[0].options.processId, 1234);
assert.equal(sequenceActions[1].options.key, '^t');
assert.equal(sequenceActions[2].options.text, 'https://chatgpt.com');

// Stop clears feedback state.
await fbCall('computer_stop');
const stopped = text(await fbCall('computer_feedback_status'));
assert.equal(stopped.lastAction, null);
assert.equal(stopped.observation.hash, null);
void originalCapture;

// Control owner gates AI tools and exposes take/return/emergency transitions.
let owner = 'NONE';
let mockActive = false;
const mockControl = {
  status: () => ({ owner, generation: 0, changedAt: null, reason: '', lastUserInputAt: null, sessionActive: mockActive, guardActive: true }),
  takeControl: () => { owner = 'USER'; return mockControl.status(); },
  returnControl: () => { owner = mockActive ? 'AI' : 'NONE'; return mockControl.status(); },
  emergencyStop: () => { owner = 'USER'; return mockControl.status(); },
  setSessionActive: active => { mockActive = Boolean(active); if (mockActive) owner = 'AI'; else if (owner === 'AI') owner = 'NONE'; },
  ensureAiAllowed: () => { if (owner === 'USER') throw new Error('User has taken control of the desktop.'); }
};
const controlTools = new Map();
registerComputerTools({ server: { registerTool(name, config, handler) { controlTools.set(name, handler); } }, z, desktopAction, fs, os, enabled: true, captureJpeg: async () => Buffer.from('frame'), control: mockControl });
const controlCall = async (name, args = {}) => controlTools.get(name)(args);
assert.equal(text(await controlCall('computer_take_control')).owner, 'USER');
assert.equal((await controlCall('computer_start')).isError, true);
assert.equal((await controlCall('computer_move', { x: 1, y: 2 })).isError, true);
assert.equal(text(await controlCall('computer_return_control')).owner, 'NONE');
assert.equal(text(await controlCall('computer_start')).active, true);
const emergency = text(await controlCall('computer_emergency_stop'));
assert.equal(emergency.stopped, true);
assert.equal(emergency.owner, 'USER');
assert.equal(emergency.sessionActive, false);
assert.equal((await controlCall('computer_start')).isError, true);
assert.equal(text(await controlCall('computer_return_control')).owner, 'NONE');
assert.equal(text(await controlCall('computer_start')).active, true);
assert.equal(text(await controlCall('computer_control_status')).owner, 'AI');

// A user interrupt during a compound sequence cancels the remainder and is reported distinctly.
const interruptActions = [];
actionBehavior = async action => {
  interruptActions.push(action);
  if (action === 'Click') owner = 'USER';
  return 'OK';
};
const interrupted = await controlCall('computer_sequence', { coordinateSpace: 'physical', feedback: false, actions: [
  { action: 'click', x: 10, y: 20, button: 'left' },
  { action: 'type', text: 'must-not-be-typed' },
  { action: 'keypress', keys: '{ENTER}' }
] });
assert.equal(interrupted.isError, true);
assert.equal(text(interrupted).status, 'cancelled');
assert.equal(text(interrupted).completed, 1);
assert.equal(text(interrupted).outcome, 'partial');
assert.deepEqual(interruptActions, ['Click']);
const geometry = getScreenshotGeometry({ x: 0, y: 0, width: 1920, height: 1080 });
assert.equal(geometry.imageWidth, 1648);
assert.equal(geometry.imageHeight, 927);
assert.deepEqual(screenshotToPhysicalPoint(824, 464, { x: 0, y: 0, width: 1920, height: 1080 }), { x: 960, y: 541 });
assert.deepEqual(screenshotToPhysicalPoint(0, 0, { x: -1920, y: -120, width: 3840, height: 2160 }), { x: -1920, y: -120 });
assert.throws(() => screenshotToPhysicalPoint(1648, 0, { width: 1920, height: 1080 }), RangeError);
console.log('COORDINATE_SCALING', 'PASS');
console.log('CONTROL_LOGIC', 'PASS');
console.log('FEEDBACK_LOGIC', 'PASS');
