import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchSendKeys, parseSendKeysSequence } from './sendkeys-to-virtual-keys.mjs';

test('maps named SendKeys keys and modifiers to virtual-key codes', () => {
  assert.deepEqual(parseSendKeysSequence('{ENTER}'), [0x0d]);
  assert.deepEqual(parseSendKeysSequence('{ESC}'), [0x1b]);
  assert.deepEqual(parseSendKeysSequence('^a'), [0x11, 0x41]);
  assert.deepEqual(parseSendKeysSequence('%({TAB})'), [0x12, 0x09]);
  assert.deepEqual(parseSendKeysSequence('+7'), [0x10, 0x37]);
  assert.throws(() => parseSendKeysSequence('{F1}'), /Unsupported Blood key sequence/);
});

test('dispatches key-down in order and key-up in reverse order', async () => {
  const calls = [];
  const worker = { key: async (key, down) => calls.push([key, down]) };
  assert.equal(await dispatchSendKeys(worker, '^a'), 'KEY_OK');
  assert.deepEqual(calls, [[0x11, true], [0x41, true], [0x41, false], [0x11, false]]);
});

test('releases an already pressed modifier if a later key dispatch fails', async () => {
  const calls = [];
  const worker = { key: async (key, down) => { calls.push([key, down]); if (key === 0x41 && down) throw new Error('dispatch failed'); } };
  await assert.rejects(dispatchSendKeys(worker, '^a'), /dispatch failed/);
  assert.deepEqual(calls, [[0x11, true], [0x41, true], [0x11, false]]);
});

test('a user takeover between keys stops new key-downs and still releases held modifiers', async () => {
  const calls = [];
  let checks = 0;
  const worker = { key: async (key, down) => calls.push([key, down]) };
  const guard = () => { checks++; if (checks > 1) throw new Error('Action cancelled: user took control of the desktop.'); };
  await assert.rejects(dispatchSendKeys(worker, '^a', guard), /user took control/);
  assert.deepEqual(calls, [[0x11, true], [0x11, false]]);
});
