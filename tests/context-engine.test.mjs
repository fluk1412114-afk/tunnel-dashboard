/**
 * Phase 1 — Context Engine tests
 * Covers: missing UIA element, foreground change, coordinate mismatch,
 * off-screen element, blind context, and native capture path availability.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const toFileUrl = (p) => 'file:///' + String(p).replace(/\\/g, '/');
const CE = toFileUrl(path.join(ROOT, 'remote-mcp-bridge', 'context-engine.mjs'));
const { captureContext, findElement, verifyTargetBeforeAction } = await import(CE);

function geom(w = 1920, h = 1080) {
  return { screenWidth: w, screenHeight: h, dpiScale: 1 };
}

function makeSnapshot(overrides = {}) {
  return {
    capturedAt: new Date().toISOString(),
    hasFrame: true,
    hasUia: true,
    foreground: {
      windowHandle: '111',
      processId: 42,
      processName: 'notepad',
      title: 'Untitled',
      isForeground: true,
      state: 'normal',
      bounds: { left: 0, top: 0, width: 800, height: 600 }
    },
    uiaElements: [
      { name: 'Save', automationId: 'btnSave', controlType: 'Button', bounds: { left: 10, top: 10, width: 80, height: 30 } },
      { name: 'File', automationId: 'menuFile', controlType: 'MenuItem', bounds: { left: 100, top: 10, width: 50, height: 20 } }
    ],
    geometry: geom(),
    warnings: [],
    ...overrides
  };
}

// ── captureContext ─────────────────────────────────────────────────────────

test('captureContext merges frame, geometry, foreground and UIA', async () => {
  const snap = await captureContext({
    captureFrame: async () => Buffer.from([0xff, 0xd8]),
    desktopAction: async (action) => {
      if (action === 'ScreenInfo') return { screenWidth: 1920, screenHeight: 1080, dpiScale: 1 };
      if (action === 'GetForegroundWindow') return { windowHandle: 111, processId: 42, processName: 'notepad', title: 'Untitled' };
      if (action === 'AccessibilityTree') return { elements: [{ name: 'OK', bounds: [5, 5, 40, 20] }] };
      throw new Error('unexpected action ' + action);
    }
  });
  assert.equal(snap.hasFrame, true);
  assert.equal(snap.hasUia, true);
  assert.equal(snap.foreground.windowHandle, '111');
  assert.equal(snap.uiaElements.length, 1);
  assert.equal(snap.uiaElements[0].bounds.left, 5);
  assert.equal(snap.geometry.screenWidth, 1920);
  assert.deepEqual(snap.warnings, []);
});

test('captureContext: missing UIA produces warning and hasUia=false', async () => {
  const snap = await captureContext({
    captureFrame: async () => Buffer.from([1]),
    desktopAction: async (action) => {
      if (action === 'ScreenInfo') return { screenWidth: 800, screenHeight: 600 };
      if (action === 'GetForegroundWindow') return { windowHandle: 5 };
      if (action === 'AccessibilityTree') return { elements: [] };
    }
  });
  assert.equal(snap.hasUia, false);
  assert.ok(snap.warnings.some(w => /no elements/i.test(w)), JSON.stringify(snap.warnings));
});

test('captureContext: blind context (no frame, no UIA) warns', async () => {
  const snap = await captureContext({
    captureFrame: async () => null,
    desktopAction: async (action) => {
      if (action === 'ScreenInfo') return { screenWidth: 800, screenHeight: 600 };
      if (action === 'GetForegroundWindow') return { windowHandle: 5 };
      if (action === 'AccessibilityTree') throw new Error('UIA unavailable');
    }
  });
  assert.equal(snap.hasFrame, false);
  assert.equal(snap.hasUia, false);
  assert.ok(snap.warnings.some(w => /blind/i.test(w)), JSON.stringify(snap.warnings));
});

test('captureContext: native capture works when frame path returns a buffer', async () => {
  const snap = await captureContext({
    captureFrame: async () => Buffer.alloc(4, 1),
    desktopAction: async () => { throw new Error('desktop IPC down'); }
  });
  assert.equal(snap.hasFrame, true);
  assert.ok(snap.warnings.some(w => /ScreenInfo failed/.test(w)));
  assert.equal(snap.geometry, null);
});

test('captureContext: off-screen UIA bounds produce warning', async () => {
  const snap = await captureContext({
    captureFrame: async () => Buffer.from([1]),
    geometry: geom(800, 600),
    desktopAction: async (action) => {
      if (action === 'GetForegroundWindow') return { windowHandle: 9 };
      if (action === 'AccessibilityTree') return { elements: [
        { name: 'good', bounds: [0, 0, 10, 10] },
        { name: 'far', bounds: [5000, 5000, 10, 10] }
      ] };
    }
  });
  assert.ok(snap.warnings.some(w => /off-screen/i.test(w)), JSON.stringify(snap.warnings));
});

// ── findElement ────────────────────────────────────────────────────────────

test('findElement: missing element returns element=null with warning', () => {
  const res = findElement(makeSnapshot(), { automationId: 'btnNope' });
  assert.equal(res.element, null);
  assert.ok(res.warnings.some(w => /not found/i.test(w)));
});

test('findElement: matched by name and controlType', () => {
  const res = findElement(makeSnapshot(), { name: 'Save', controlType: 'Button' });
  assert.equal(res.element.automationId, 'btnSave');
  assert.equal(res.warnings.length, 0);
});

test('findElement: multiple matches warn', () => {
  const snap = makeSnapshot();
  snap.uiaElements.push({ name: 'Save', automationId: 'btnSave2', controlType: 'Button', bounds: { left: 0, top: 0, width: 1, height: 1 } });
  const res = findElement(snap, { name: 'Save', controlType: 'Button' });
  assert.equal(res.element.automationId, 'btnSave');
  assert.ok(res.warnings.some(w => /matched selector/i.test(w)));
});

test('findElement: off-screen matched element flags offScreen=true', () => {
  const snap = makeSnapshot();
  snap.uiaElements[0].bounds = { left: 3000, top: 0, width: 50, height: 20 };
  const res = findElement(snap, { automationId: 'btnSave' });
  assert.equal(res.element != null, true);
  assert.equal(res.offScreen, true);
  assert.ok(res.warnings.some(w => /outside screen bounds/i.test(w)));
});

// ── verifyTargetBeforeAction ───────────────────────────────────────────────

test('verifyTargetBeforeAction: happy path ok with covering element', () => {
  const res = verifyTargetBeforeAction(makeSnapshot(), { x: 50, y: 25 }, '111');
  assert.equal(res.ok, true);
  assert.equal(res.warnings.length, 0);
});

test('verifyTargetBeforeAction: foreground changed produces warning', () => {
  const res = verifyTargetBeforeAction(makeSnapshot(), { x: 50, y: 25 }, '999');
  assert.equal(res.ok, true);
  assert.ok(res.warnings.some(w => /Foreground window changed/i.test(w)));
});

test('verifyTargetBeforeAction: coordinate outside screen bounds fails', () => {
  const res = verifyTargetBeforeAction(makeSnapshot(), { x: 5000, y: 25 }, '111');
  assert.equal(res.ok, false);
  assert.ok(res.warnings.some(w => /outside screen bounds/i.test(w)));
});

test('verifyTargetBeforeAction: point not covered by any UIA element warns', () => {
  const res = verifyTargetBeforeAction(makeSnapshot(), { x: 700, y: 500 }, '111');
  assert.equal(res.ok, true);
  assert.ok(res.warnings.some(w => /No UIA element covers/i.test(w)));
});
