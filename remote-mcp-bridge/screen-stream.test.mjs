import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { startScreenStream } from './screen-stream.mjs';

const probe = createServer();
await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const { port } = probe.address();
await new Promise(resolve => probe.close(resolve));
process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_HOST = '127.0.0.1';
process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_PORT = String(port);
process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE = '0';
let captures = 0;
let captureDelayMs = 15;
let concurrentCaptures = 0;
let maxConcurrentCaptures = 0;
const stream = await startScreenStream({
  dataRoot: process.env.TEMP,
  captureJpeg: async () => {
    concurrentCaptures++;
    maxConcurrentCaptures = Math.max(maxConcurrentCaptures, concurrentCaptures);
    try {
      const current = ++captures;
      await new Promise(resolve => setTimeout(resolve, captureDelayMs));
      if (current === 1) throw new Error('transient capture failure');
      return Buffer.from(`frame-${current}`);
    } finally { concurrentCaptures--; }
  },
  isBusy: () => false
});
try {
  const started = stream.start({ fps: 10, quality: 40, maxWidth: 640, background: false });
  assert.equal(started.active, true);
  assert.equal(started.background, false);
  // On-demand capture: drive captures explicitly (no continuous background loop).
  await stream.refresh().catch(() => {});
  await new Promise(resolve => setTimeout(resolve, 20));
  await stream.refresh().catch(() => {});
  const latest = stream.latest();
  assert.ok(latest, 'on-demand capture should produce a frame');
  assert.ok(latest.frame.length > 0);
  assert.ok(latest.ageMs < 500);
  assert.ok(captures >= 2, 'refresh should capture new frames');
  const snapshot = stream.snapshot();
  assert.equal(snapshot.captureErrors, 1, 'capture failures should be counted');
  assert.equal(snapshot.lastCaptureError, null, 'a successful capture should clear the last error');
  assert.ok(snapshot.lastCaptureDurationMs >= 0);
  assert.ok(snapshot.averageCaptureDurationMs >= 0);
  assert.equal(maxConcurrentCaptures, 1, 'captures must stay serialized');
  const beforeRefresh = captures;
  const refreshed = await stream.refresh();
  assert.ok(refreshed);
  assert.ok(captures >= beforeRefresh + 1, 'refresh should capture a new frame immediately');
  assert.ok(refreshed.ageMs < 100);
  captureDelayMs = 110;
  for (let i = 0; i < 4; i++) { await stream.refresh().catch(() => {}); await new Promise(resolve => setTimeout(resolve, 20)); }
  const adaptiveSnapshot = stream.snapshot();
  assert.ok(adaptiveSnapshot.fps < adaptiveSnapshot.targetFps, 'adaptive FPS should reduce capture rate when capture latency exceeds the frame budget');
  assert.equal(adaptiveSnapshot.adaptiveFps, true);
  const stopped = stream.stop();
  assert.equal(stopped.active, false);
  assert.equal(stream.latest(), null);
  console.log(JSON.stringify({ pass: true, captures, latestAgeMs: latest.ageMs, captureErrors: snapshot.captureErrors, adaptiveFps: adaptiveSnapshot.fps, targetFps: adaptiveSnapshot.targetFps, maxConcurrentCaptures }));
} finally {
  await stream.shutdown();
}