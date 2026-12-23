import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import * as z from 'zod/v4';
import { registerComputerTools } from './computer-tools.mjs';

const tools = new Map();
const server = { registerTool(name, config, handler) { tools.set(name, handler); } };
let frame = Buffer.from('frame-a');
let actionBehavior = async () => 'CLICK_OK';
const desktopAction = async (action) => actionBehavior(action);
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

// Default (feedback=false) keeps the legacy plain-text output.
actionBehavior = async () => 'CLICK_OK';
assert.equal((await fbCall('computer_click', { x: 1, y: 2 })).content[0].text, 'CLICK_OK');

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
console.log('CONTROL_LOGIC', 'PASS');
console.log('FEEDBACK_LOGIC', 'PASS');
