import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBridgeStatus } from '../bridge-readiness.mjs';

const startupId = '12345678-1234-4234-8234-123456789abc';
const pidAlive = pid => pid === 100 || pid === 200;

test('uses a live readiness marker first', () => {
  const marker = { startupId, bridgePid: 100, ready: true, toolsCount: 80, upstreams: [] };
  const result = resolveBridgeStatus({ marker, catalog: null, startupId, pidAlive, serenaEnabled: false });
  assert.equal(result.source, 'readiness-marker');
  assert.equal(result.bridgePid, 100);
});

test('recovers readiness from a matching live tool catalog when marker PID is stale', () => {
  const marker = { startupId, bridgePid: 999, ready: true, toolsCount: 80 };
  const catalog = { startupId, pid: 200, tools: Array.from({ length: 118 }, () => ({})), upstreams: [{ name: 'Serena', connected: true, tools: 34 }] };
  const result = resolveBridgeStatus({ marker, catalog, startupId, pidAlive, serenaEnabled: true });
  assert.equal(result.source, 'tool-catalog-fallback');
  assert.equal(result.bridgePid, 200);
  assert.equal(result.toolsCount, 118);
  assert.equal(result.ready, true);
});

test('does not recover from a different startup session', () => {
  const catalog = { startupId: 'other-session', pid: 200, tools: [{}], upstreams: [{ name: 'Serena', connected: true, tools: 1 }] };
  assert.equal(resolveBridgeStatus({ marker: null, catalog, startupId, pidAlive }), null);
});

test('does not mark Serena ready when its upstream is disconnected', () => {
  const catalog = { startupId, pid: 200, tools: [{}, {}], upstreams: [{ name: 'Serena', connected: false, tools: 0 }] };
  assert.equal(resolveBridgeStatus({ marker: null, catalog, startupId, pidAlive, serenaEnabled: true }), null);
});

test('does not trust a dead catalog process', () => {
  const catalog = { startupId, pid: 999, tools: [{}], upstreams: [{ name: 'Serena', connected: true, tools: 1 }] };
  assert.equal(resolveBridgeStatus({ marker: null, catalog, startupId, pidAlive, serenaEnabled: true }), null);
});
