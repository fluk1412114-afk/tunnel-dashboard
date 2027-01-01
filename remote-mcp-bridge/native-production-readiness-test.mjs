import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import fs from 'node:fs/promises';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { startScreenStream, encodeBgraFrameToJpeg } from './screen-stream.mjs';

const samplePixels = Buffer.from([
  0, 0, 255, 255, 0, 255, 0, 255,
  255, 0, 0, 255, 255, 255, 255, 255
]);
const validJpeg = encodeBgraFrameToJpeg({ width: 2, height: 2, format: 'BGRA32', pixels: samplePixels }, { quality: 80, maxWidth: 2 });

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function freePort() {
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}
async function waitFor(check, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await sleep(50);
  }
  throw new Error('Timed out waiting for ' + label);
}
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}
async function setMode(mode, httpPort, ipcPort) {
  process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_HOST = '127.0.0.1';
  process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_PORT = String(httpPort);
  process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_PORT = String(ipcPort);
  if (mode === 'legacy') process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE = '0';
  else delete process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE;
  if (mode === 'missing-exe') process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_EXE = path.resolve('nonexistent-native-capture-readiness-test.exe');
  else if (process.env.TD_TEST_NATIVE_CAPTURE_EXE) process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_EXE = path.resolve(process.env.TD_TEST_NATIVE_CAPTURE_EXE);
  else delete process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_EXE;
}
async function openStream(mode) {
  const httpPort = await freePort();
  // The live native worker binary connects to the fixed protocol port 47631.
  const ipcPort = mode === 'default' ? 47631 : await freePort();
  await setMode(mode, httpPort, ipcPort);
  let legacyCalls = 0;
  const stream = await startScreenStream({
    dataRoot: process.env.TEMP,
    captureJpeg: async () => { legacyCalls++; return validJpeg; },
    isBusy: () => false
  });
  return { stream, httpPort, legacyCalls: () => legacyCalls };
}
async function fetchLatest(stream, httpPort) {
  const res = await fetch(`http://127.0.0.1:${httpPort}/screen/latest`, { headers: { authorization: `Bearer ${stream.token}` } });
  if (res.status !== 200) return { status: res.status, width: 0, height: 0 };
  const decoded = jpeg.decode(Buffer.from(await res.arrayBuffer()));
  return { status: res.status, width: decoded.width, height: decoded.height };
}
async function waitNative(stream) {
  await waitFor(() => {
    const snap = stream.snapshot();
    return snap.captureSource === 'native' && snap.nativePid && snap.nativeFrames > 0 ? snap : null;
  }, 15000, 'native capture');
  return stream.snapshot();
}

const results = { startedAt: new Date().toISOString(), scenarios: {} };

// 1. Default mode (no env override): native starts and serves frames.
{
  const { stream, httpPort } = await openStream('default');
  try {
    stream.start({ fps: 8, quality: 45, maxWidth: 640, background: false, adaptiveFps: false });
    const snap = await waitNative(stream);
    const latest = await fetchLatest(stream, httpPort);
    assert.equal(latest.status, 200);
    assert.equal(snap.captureSource, 'native');
    assert.ok(snap.nativePid > 0);
    results.scenarios.defaultNative = { pass: true, nativePid: snap.nativePid, source: snap.captureSource, nativeFrames: snap.nativeFrames, latest };

    // 2. Quick stop -> start in the same tick restores native capture.
    const firstPid = snap.nativePid;
    stream.stop();
    stream.start({ fps: 8, quality: 45, maxWidth: 640, background: false, adaptiveFps: false });
    const restarted = await waitNative(stream);
    assert.ok(restarted.nativePid > 0 && restarted.nativePid !== firstPid, 'restart should spawn a new native worker');
    assert.equal(restarted.captureSource, 'native');
    await waitFor(() => !pidAlive(firstPid), 3000, 'old native process exit');
    results.scenarios.quickStopStart = { pass: true, firstPid, secondPid: restarted.nativePid, source: restarted.captureSource, nativeFrames: restarted.nativeFrames };

    // 3. Native process crash falls back to legacy without restarting the stream.
    const beforeCrash = restarted.framesCaptured;
    process.kill(restarted.nativePid);
    const fallbackSnap = await waitFor(async () => {
      try { await stream.refresh(); } catch { }
      const s = stream.snapshot();
      return s.captureSource === 'legacy' && s.nativePid === null ? s : null;
    }, 8000, 'legacy fallback after native crash');
    assert.equal(fallbackSnap.nativePid, null);
    const fallbackLatest = await fetchLatest(stream, httpPort);
    assert.equal(fallbackLatest.status, 200);
    assert.equal(fallbackLatest.width, 2);
    results.scenarios.crashFallback = { pass: true, source: fallbackSnap.captureSource, lastCaptureError: fallbackSnap.lastCaptureError, latest: fallbackLatest };
  } finally {
    await stream.shutdown();
  }
}

// 4. Legacy switch (TUNNEL_DASHBOARD_NATIVE_CAPTURE=0): no native worker, legacy frames only.
{
  const { stream, httpPort, legacyCalls } = await openStream('legacy');
  try {
    stream.start({ fps: 8, quality: 60, maxWidth: 640, background: false, adaptiveFps: false });
    await waitFor(async () => { try { await stream.refresh(); } catch { } const s = stream.snapshot(); return s.framesCaptured >= 2 ? s : null; }, 5000, 'legacy frames');
    await sleep(600);
    const snap = stream.snapshot();
    assert.equal(snap.captureSource, 'legacy');
    assert.equal(snap.nativePid, null);
    assert.ok(legacyCalls() >= 2, 'legacy capture should be used');
    const latest = await fetchLatest(stream, httpPort);
    assert.equal(latest.status, 200);
    assert.equal(latest.width, 2);
    results.scenarios.legacySwitch = { pass: true, source: snap.captureSource, legacyCalls: legacyCalls(), latest };
  } finally {
    await stream.shutdown();
  }
}

// 5. Default mode with a missing executable falls back to legacy.
{
  const { stream, httpPort, legacyCalls } = await openStream('missing-exe');
  try {
    stream.start({ fps: 8, quality: 60, maxWidth: 640, background: false, adaptiveFps: false });
    const snap = await waitFor(async () => {
      try { await stream.refresh(); } catch { }
      const s = stream.snapshot();
      return s.captureSource === 'legacy' && s.nativePid === null && legacyCalls() >= 2 ? s : null;
    }, 5000, 'legacy fallback on missing exe');
    assert.equal(snap.captureSource, 'legacy');
    const latest = await fetchLatest(stream, httpPort);
    assert.equal(latest.status, 200);
    results.scenarios.missingExeFallback = { pass: true, source: snap.captureSource, legacyCalls: legacyCalls(), latest };
  } finally {
    await stream.shutdown();
  }
}

// 6. Five default-mode start/stop cycles: each connects native and releases its process.
{
  const cycles = [];
  for (let cycle = 1; cycle <= 5; cycle++) {
    const { stream } = await openStream('default');
    try {
      stream.start({ fps: 8, quality: 45, maxWidth: 640, background: false, adaptiveFps: false });
      const snap = await waitNative(stream);
      cycles.push({ cycle, pass: true, nativePid: snap.nativePid, nativeFrames: snap.nativeFrames });
    } finally {
      await stream.shutdown();
    }
    const last = cycles[cycles.length - 1];
    await waitFor(() => !pidAlive(last.nativePid), 3000, 'native process exit after shutdown');
  }
  results.scenarios.startStopCycles = { pass: true, cycles };
}

results.finishedAt = new Date().toISOString();
results.pass = true;
const metricsPath = path.resolve(process.env.TD_TEST_METRICS_PATH || 'phase10-production-readiness-metrics.json');
await fs.writeFile(metricsPath, JSON.stringify(results, null, 2), 'utf8');
console.log(JSON.stringify(results, null, 2));
