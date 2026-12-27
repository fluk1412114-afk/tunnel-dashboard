import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateTunnelStatus, MCP_WAITING_TIMEOUT_MS, MCP_WAITING_WARNING } from '../multi-tunnel.mjs';

test('tools complete -> ready', () => {
  const view = evaluateTunnelStatus({ running: true, ready: true, toolsCount: 34 });
  assert.equal(view.state, 'ready');
  assert.match(view.text, /พร้อม/);
});

test('tools not yet available -> waiting for MCP tools', () => {
  const now = Date.now();
  const view = evaluateTunnelStatus({ running: true, ready: false, toolsCount: 0, waitingSince: now - 1000, now });
  assert.equal(view.state, 'waiting');
  assert.match(view.text, /รอ MCP tools/);
});

test('waiting past the limit -> warning text', () => {
  const now = Date.now();
  const view = evaluateTunnelStatus({ running: true, ready: false, toolsCount: 0, waitingSince: now - MCP_WAITING_TIMEOUT_MS, now });
  assert.equal(view.state, 'warning');
  assert.equal(view.text, MCP_WAITING_WARNING);
});
