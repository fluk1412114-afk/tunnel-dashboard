import assert from 'node:assert/strict';
import { createConnection, createServer } from 'node:net';
import fs from 'node:fs/promises';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { startNativeCaptureIpc } from './native-capture-ipc.mjs';
import { startScreenStream, encodeBgraFrameToJpeg } from './screen-stream.mjs';

const FRAME_MAGIC = 0x31444654;

async function freePort() {
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

function makeHeader({ magic = FRAME_MAGIC, version = 1, width = 2, height = 2, payloadBytes = 16, sequence = 1n, timestampQpc = 100n, qpcFrequency = 1000n, flags = 0 } = {}) {
  const header = Buffer.alloc(48);
  header.writeUInt32LE(magic, 0);
  header.writeUInt32LE(version, 4);
  header.writeUInt32LE(width, 8);
  header.writeUInt32LE(height, 12);
  header.writeUInt32LE(payloadBytes, 16);
  header.writeUInt32LE(flags, 20);
  header.writeBigUInt64LE(sequence, 24);
  header.writeBigUInt64LE(timestampQpc, 32);
  header.writeBigUInt64LE(qpcFrequency, 40);
  return header;
}

const samplePixels = Buffer.from([
  0, 0, 255, 255, 0, 255, 0, 255,
  255, 0, 0, 255, 255, 255, 255, 255
]);
const validLegacyJpeg = encodeBgraFrameToJpeg({ width: 2, height: 2, format: 'BGRA32', pixels: samplePixels }, { quality: 80, maxWidth: 2 });

async function runIpcFaultTests() {
  const results = {};

  // 1. Invalid frame header
  {
    const errors = [];
    const ipc = await startNativeCaptureIpc({ port: 0, onError: err => errors.push(err.message) });
    const sock = createConnection(ipc.address.port, '127.0.0.1');
    await new Promise(r => sock.once('connect', r));
    sock.write(makeHeader({ magic: 0xdeadbeef }));
    await new Promise(r => sock.once('close', r));
    await ipc.close();
    assert.ok(errors.some(e => /Unsupported native capture frame header/i.test(e)), `Expected header error, got: ${errors}`);
    results.invalidHeader = { pass: true, error: errors[0] };
  }

  // 2. Incomplete frame payload (truncated stream)
  {
    const errors = [];
    const ipc = await startNativeCaptureIpc({ port: 0, onError: err => errors.push(err.message) });
    const sock = createConnection(ipc.address.port, '127.0.0.1');
    await new Promise(r => sock.once('connect', r));
    sock.write(makeHeader({ width: 2, height: 2, payloadBytes: 16, sequence: 1n }));
    sock.write(Buffer.alloc(4));
    sock.end();
    await new Promise(r => sock.once('close', r));
    await ipc.close();
    assert.ok(errors.some(e => /Truncated native capture stream/i.test(e)), `Expected truncated error, got: ${errors}`);
    results.incompletePayload = { pass: true, error: errors[0] };
  }

  // 3. Non-contiguous sequence
  {
    const errors = [];
    const ipc = await startNativeCaptureIpc({ port: 0, onError: err => errors.push(err.message) });
    const sock = createConnection(ipc.address.port, '127.0.0.1');
    await new Promise(r => sock.once('connect', r));
    sock.write(makeHeader({ sequence: 5n }));
    sock.write(Buffer.alloc(16));
    await new Promise(r => sock.once('close', r));
    await ipc.close();
    assert.ok(errors.some(e => /Non-contiguous frame sequence/i.test(e)), `Expected sequence error, got: ${errors}`);
    results.nonContiguousSequence = { pass: true, error: errors[0] };
  }

  // 4. TCP connection reset (abrupt destroy)
  {
    const errors = [];
    const ipc = await startNativeCaptureIpc({ port: 0, onError: err => errors.push(err.message) });
    const sock = createConnection(ipc.address.port, '127.0.0.1');
    await new Promise(r => sock.once('connect', r));
    sock.write(makeHeader({ sequence: 1n }));
    sock.resetAndDestroy();
    await new Promise(r => setTimeout(r, 100));
    const snap = ipc.snapshot();
    await ipc.close();
    assert.equal(snap.activeClients, 0);
    results.tcpReset = { pass: true, activeClientsAfterReset: snap.activeClients, errorsSeen: errors.length };
  }

  // 5. IPC idle timeout
  {
    const errors = [];
    const ipc = await startNativeCaptureIpc({ port: 0, idleTimeoutMs: 150, onError: err => errors.push(err.message) });
    const sock = createConnection(ipc.address.port, '127.0.0.1');
    await new Promise(r => sock.once('connect', r));
    await new Promise(r => sock.once('close', r));
    const snap = ipc.snapshot();
    await ipc.close();
    assert.equal(snap.timeouts, 1);
    assert.ok(errors.some(e => /idle timeout/i.test(e)), `Expected timeout error, got: ${errors}`);
    results.ipcTimeout = { pass: true, timeouts: snap.timeouts, error: errors[0] };
  }

  // 6. Malformed dimensions/payload size are rejected
  {
    const errors = [];
    const ipc = await startNativeCaptureIpc({ port: 0, onError: err => errors.push(err.message) });
    const sock = createConnection(ipc.address.port, '127.0.0.1');
    await new Promise(r => sock.once('connect', r));
    sock.on('error', () => {});
    sock.write(makeHeader({ width: 2, height: 2, payloadBytes: 15 }));
    sock.write(Buffer.alloc(15));
    await new Promise(r => sock.once('close', r));
    await ipc.close();
    assert.ok(errors.some(e => /Invalid native capture frame dimensions or payload size/i.test(e)), `Expected size error, got: ${errors}`);
    results.invalidPayloadSize = { pass: true, error: errors[0] };
  }

  // 7. Reserved flags field is accepted with any value (no per-session token)
  {
    const errors = [];
    const frames = [];
    const ipc = await startNativeCaptureIpc({ port: 0, onFrame: f => frames.push(f), onError: err => errors.push(err.message) });
    const sock = createConnection(ipc.address.port, '127.0.0.1');
    await new Promise(r => sock.once('connect', r));
    sock.on('error', () => {});
    sock.write(Buffer.concat([makeHeader({ flags: 0xffffffff, sequence: 1n }), Buffer.alloc(16)]));
    const deadline = Date.now() + 1000;
    while (frames.length < 1 && Date.now() < deadline) await new Promise(r => setTimeout(r, 5));
    sock.destroy();
    await ipc.close();
    assert.equal(frames.length, 1);
    assert.equal(frames[0].sequence, 1n);
    assert.equal(errors.length, 0, errors.join('; '));
    results.reservedFlags = { pass: true, frames: frames.length };
  }

  // 8. Closing a session closes its port; a new session can bind the same port again
  {
    const frames = [];
    const first = await startNativeCaptureIpc({ port: 0, onFrame: f => frames.push(f) });
    const port = first.address.port;
    const sock = createConnection(port, '127.0.0.1');
    await new Promise(r => sock.once('connect', r));
    sock.on('error', () => {});
    sock.write(Buffer.concat([makeHeader({ sequence: 1n }), Buffer.alloc(16)]));
    const deadline = Date.now() + 1000;
    while (frames.length < 1 && Date.now() < deadline) await new Promise(r => setTimeout(r, 5));
    sock.destroy();
    await first.close();
    const outcome = await new Promise(resolve => {
      const probe = createConnection(port, '127.0.0.1');
      probe.once('connect', () => { probe.destroy(); resolve('connected'); });
      probe.once('error', err => resolve(err.code || err.message));
    });
    assert.equal(outcome, 'ECONNREFUSED', `expected closed port, got ${outcome}`);
    const secondFrames = [];
    const second = await startNativeCaptureIpc({ port, onFrame: f => secondFrames.push(f) });
    const sock2 = createConnection(port, '127.0.0.1');
    await new Promise(r => sock2.once('connect', r));
    sock2.on('error', () => {});
    sock2.write(Buffer.concat([makeHeader({ sequence: 1n }), Buffer.alloc(16)]));
    const deadline2 = Date.now() + 1000;
    while (secondFrames.length < 1 && Date.now() < deadline2) await new Promise(r => setTimeout(r, 5));
    sock2.destroy();
    await second.close();
    assert.equal(secondFrames.length, 1);
    assert.equal(secondFrames[0].sequence, 1n);
    results.sessionRestart = { pass: true, port, frames: frames.length, restartedFrames: secondFrames.length };
  }

  return results;
}

async function runFallbackAndCycleTests() {
  const results = { nativeFallbackRounds: [], startupShutdownCycles: [] };

  // 3 rounds of native crash/exit fallback to legacy capture without restarting bridge
  for (let round = 1; round <= 3; round++) {
    const httpPort = await freePort();
    const ipcPort = await freePort();
    process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_HOST = '127.0.0.1';
    process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_PORT = String(httpPort);
    process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE = '1';
    process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_PORT = String(ipcPort);
    process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_EXE = path.resolve('nonexistent-native-capture-for-fallback-test.exe');

    let legacyCalls = 0;
    const stream = await startScreenStream({
      dataRoot: process.env.TEMP,
      captureJpeg: async () => {
        legacyCalls++;
        return validLegacyJpeg;
      },
      isBusy: () => false
    });
    try {
      stream.start({ fps: 8, quality: 60, maxWidth: 640, background: true, adaptiveFps: false });
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && stream.snapshot().framesCaptured < 2) {
        await new Promise(r => setTimeout(r, 50));
      }
      const res1 = await fetch(`http://127.0.0.1:${httpPort}/screen/latest`, { headers: { authorization: `Bearer ${stream.token}` } });
      assert.equal(res1.status, 200);
      assert.match(res1.headers.get('content-type'), /image\/jpeg/);
      const seq1 = Number(res1.headers.get('x-frame-sequence'));
      const buf1 = Buffer.from(await res1.arrayBuffer());
      const decoded = jpeg.decode(buf1);
      assert.equal(decoded.width, 2);
      assert.equal(decoded.height, 2);

      await new Promise(r => setTimeout(r, 300));
      const res2 = await fetch(`http://127.0.0.1:${httpPort}/screen/latest`, { headers: { authorization: `Bearer ${stream.token}` } });
      assert.equal(res2.status, 200);
      const seq2 = Number(res2.headers.get('x-frame-sequence'));
      assert.ok(seq2 >= seq1 && seq1 >= 1, `Sequence did not advance: ${seq1} -> ${seq2}`);

      const snap = stream.snapshot();
      assert.equal(snap.captureSource, 'legacy');
      results.nativeFallbackRounds.push({ round, pass: true, legacyCalls, seq1, seq2, status: res1.status, decoded: `${decoded.width}x${decoded.height}`, lastError: snap.lastCaptureError });
    } finally {
      await stream.shutdown();
    }
  }

  // 5 rounds of startup/shutdown lifecycle
  for (let cycle = 1; cycle <= 5; cycle++) {
    const httpPort = await freePort();
    const ipcPort = await freePort();
    process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_HOST = '127.0.0.1';
    process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_PORT = String(httpPort);
    process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE = '0';
    process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_PORT = String(ipcPort);
    delete process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_EXE;

    const stream = await startScreenStream({
      dataRoot: process.env.TEMP,
      captureJpeg: async () => validLegacyJpeg,
      isBusy: () => false
    });
    stream.start({ fps: 8, quality: 60, maxWidth: 640, background: true, adaptiveFps: false });
    await new Promise(r => setTimeout(r, 150));
    const snap = stream.snapshot();
    await stream.shutdown();
    results.startupShutdownCycles.push({ cycle, pass: true, framesCaptured: snap.framesCaptured, rssBytes: process.memoryUsage().rss });
  }

  return results;
}

const startedAt = new Date().toISOString();
const ipcFaults = await runIpcFaultTests();
const fallbackAndCycles = await runFallbackAndCycleTests();
const report = {
  startedAt,
  finishedAt: new Date().toISOString(),
  pass: true,
  ipcFaults,
  fallbackAndCycles
};
const outPath = path.resolve('phase8-recovery-metrics.json');
await fs.writeFile(outPath, JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify(report, null, 2));
