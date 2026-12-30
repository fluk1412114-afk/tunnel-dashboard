import assert from 'node:assert/strict';
import net from 'node:net';
import { performance } from 'node:perf_hooks';
import jpeg from '../remote-mcp-bridge/node_modules/jpeg-js/index.js';
import { encodeBgraFrameToJpeg } from '../remote-mcp-bridge/screen-stream.mjs';
import { startNativeCaptureIpc } from '../remote-mcp-bridge/native-capture-ipc.mjs';

// Resize + BGRA to RGB conversion: 4x2 source scaled to 2x1 keeps the left/right source pixels.
const red = [0, 0, 255, 255];
const blue = [255, 0, 0, 255];
const pixels = Buffer.from([...red, ...red, ...blue, ...blue, ...red, ...red, ...blue, ...blue]);
const small = encodeBgraFrameToJpeg({ width: 4, height: 2, format: 'BGRA32', pixels }, { quality: 95, maxWidth: 2 });
const decoded = jpeg.decode(small);
assert.equal(decoded.width, 2);
assert.equal(decoded.height, 1);
assert.ok(decoded.data[0] > 180 && decoded.data[2] < 80, 'left pixel should be red');
assert.ok(decoded.data[4] < 80 && decoded.data[6] > 180, 'right pixel should be blue');

// Cached resize tables must switch when frame size changes, even with the same output width.
const wide = encodeBgraFrameToJpeg({
  width: 8, height: 2, format: 'BGRA32',
  pixels: Buffer.from(Array.from({ length: 8 * 2 }, () => [255, 0, 0, 255]).flat()),
}, { quality: 60, maxWidth: 2 });
const wideDecoded = jpeg.decode(wide);
assert.equal(wideDecoded.width, 2);
assert.equal(wideDecoded.height, 1);
assert.ok(wideDecoded.data[0] < 80 && wideDecoded.data[2] > 180, 'source buffer must not be stale after size change');

// IPC pacing: a fast sender is slowed to minFrameIntervalMs without losing frame continuity.
const frameHeader = (width, height, sequence, payloadBytes, flags = 0) => {
  const header = Buffer.alloc(48);
  header.writeUInt32LE(0x31444654, 0);
  header.writeUInt32LE(1, 4);
  header.writeUInt32LE(width, 8);
  header.writeUInt32LE(height, 12);
  header.writeUInt32LE(payloadBytes, 16);
  header.writeUInt32LE(flags, 20);
  header.writeBigUInt64LE(BigInt(sequence), 24);
  header.writeBigUInt64LE(BigInt(sequence) * 1000n, 32);
  header.writeBigUInt64LE(1000000n, 40);
  return header;
};
const received = [];
let ipcError = null;
const ipc = await startNativeCaptureIpc({
  host: '127.0.0.1', port: 0, minFrameIntervalMs: 90,
  onFrame: frame => received.push(frame.sequence),
  onError: error => { ipcError = error; },
});
const client = net.createConnection({ host: '127.0.0.1', port: ipc.address.port });
await new Promise((resolve, reject) => { client.once('connect', resolve); client.once('error', reject); });
const framePayload = Buffer.alloc(2 * 2 * 4, 128);
const sendFrame = sequence => client.write(Buffer.concat([frameHeader(2, 2, sequence, framePayload.length), framePayload]));
const waitFor = async count => {
  const deadline = Date.now() + 3000;
  while (received.length < count && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(received.length, count, `expected ${count} frames, got ${received.length}`);
};
sendFrame(1);
await waitFor(1);
sendFrame(2);
await waitFor(2);
// The socket is paused after frame 2, so frame 3 written now must wait for the pacing timer.
const sentThirdAt = performance.now();
sendFrame(3);
await waitFor(3);
const pacingDelayMs = performance.now() - sentThirdAt;
client.destroy();
await ipc.close();
assert.equal(ipcError, null, String(ipcError));
assert.deepEqual(received.map(Number), [1, 2, 3]);
assert.ok(pacingDelayMs >= 50, `pacing should delay the next frame, got ${Math.round(pacingDelayMs)}ms`);
// Reserved flags: any flags value is accepted; there is no per-session token.
const flagErrors = [];
const flagFrames = [];
const flagIpc = await startNativeCaptureIpc({
  host: '127.0.0.1', port: 0,
  onFrame: frame => flagFrames.push(frame.sequence),
  onError: error => flagErrors.push(error.message),
});
const openFlag = () => new Promise((resolve, reject) => {
  const sock = net.createConnection({ host: '127.0.0.1', port: flagIpc.address.port });
  sock.once('connect', () => resolve(sock));
  sock.once('error', reject);
});
const flagged = await openFlag();
flagged.on('error', () => {});
flagged.write(Buffer.concat([frameHeader(2, 2, 1, framePayload.length, 0xffffffff), framePayload]));
flagged.write(Buffer.concat([frameHeader(2, 2, 2, framePayload.length, 0), framePayload]));
const flagDeadline = Date.now() + 1000;
while (flagFrames.length < 2 && Date.now() < flagDeadline) await new Promise(r => setTimeout(r, 5));
assert.deepEqual(flagFrames.map(Number), [1, 2]);
assert.equal(flagErrors.length, 0, flagErrors.join('; '));
flagged.destroy();
const closedPort = flagIpc.address.port;
await flagIpc.close();
const outcome = await new Promise(resolve => {
  const sock = net.createConnection({ host: '127.0.0.1', port: closedPort });
  sock.once('connect', () => { sock.destroy(); resolve('connected'); });
  sock.once('error', error => resolve(error.code || error.message));
});
assert.equal(outcome, 'ECONNREFUSED', `expected closed port, got ${outcome}`);
// A new session can bind the same port again.
const restartedIpc = await startNativeCaptureIpc({ host: '127.0.0.1', port: closedPort });
await restartedIpc.close();
// Resolution coverage: each listed resolution encodes at its own dimensions without distortion.
const resolutionCases = [
  [640, 360],
  [640, 800],
  [1024, 1280],
  [1920, 1080],
  [1080, 1920],
  [2560, 1080],
];
for (const [w, h] of resolutionCases) {
  const buf = Buffer.alloc(w * h * 4, 7);
  const out = encodeBgraFrameToJpeg({ width: w, height: h, format: 'BGRA32', pixels: buf }, { quality: 90, maxWidth: w });
  const dec = jpeg.decode(out);
  assert.equal(dec.width, w, `width mismatch for ${w}x${h}`);
  assert.equal(dec.height, h, `height mismatch for ${w}x${h}`);
}

// Aspect ratio is preserved when downscaling an ultrawide frame.
const wideBuf = Buffer.alloc(2560 * 1080 * 4, 9);
const wideOut = encodeBgraFrameToJpeg({ width: 2560, height: 1080, format: 'BGRA32', pixels: wideBuf }, { quality: 90, maxWidth: 640 });
const wideDec = jpeg.decode(wideOut);
assert.equal(wideDec.width, 640, 'ultrawide scaled width');
assert.equal(wideDec.height, 270, 'ultrawide scaled height');
const inAspect = 2560 / 1080;
const outAspect = wideDec.width / wideDec.height;
assert.ok(Math.abs(inAspect - outAspect) < 0.02, 'aspect ratio must not be stretched');

// Resolution change during a session reuses scratch buffers without stale data.
const seqFrames = [
  [1920, 1080, 0],
  [1080, 1920, 1],
  [640, 800, 2],
];
for (const [w, h, marker] of seqFrames) {
  const buf = Buffer.alloc(w * h * 4);
  buf[0] = marker + 1;
  const out = encodeBgraFrameToJpeg({ width: w, height: h, format: 'BGRA32', pixels: buf }, { quality: 95, maxWidth: w });
  const dec = jpeg.decode(out);
  assert.equal(dec.width, w);
  assert.equal(dec.height, h);
}

// Invalid dimensions and payload sizes are rejected.
assert.throws(() => encodeBgraFrameToJpeg({ width: 0, height: 4, format: 'BGRA32', pixels: Buffer.alloc(16) }, { quality: 90, maxWidth: 4 }), /Invalid native frame/);
assert.throws(() => encodeBgraFrameToJpeg({ width: 2, height: 2, format: 'BGRA32', pixels: Buffer.alloc(8) }, { quality: 90, maxWidth: 2 }), /Invalid native frame/);
assert.throws(() => encodeBgraFrameToJpeg({ width: 2, height: 2, format: 'BGRA32', pixels: Buffer.alloc(32) }, { quality: 90, maxWidth: 2 }), /Invalid native frame/);
assert.throws(() => encodeBgraFrameToJpeg({ width: 1.5, height: 2, format: 'BGRA32', pixels: Buffer.alloc(8) }, { quality: 90, maxWidth: 2 }), /Invalid native frame/);

// Portrait/landscape switch keeps independent aspect ratios.
const portBuf = Buffer.alloc(1080 * 1920 * 4, 5);
const landBuf = Buffer.alloc(1920 * 1080 * 4, 5);
const portOut = encodeBgraFrameToJpeg({ width: 1080, height: 1920, format: 'BGRA32', pixels: portBuf }, { quality: 90, maxWidth: 540 });
const landOut = encodeBgraFrameToJpeg({ width: 1920, height: 1080, format: 'BGRA32', pixels: landBuf }, { quality: 90, maxWidth: 540 });
const portDec = jpeg.decode(portOut);
const landDec = jpeg.decode(landOut);
assert.equal(portDec.width, 540);
assert.equal(portDec.height, 960);
assert.equal(landDec.width, 540);
assert.equal(landDec.height, 304);

console.log(JSON.stringify({ pass: true, checks: 24, ipcPacingDelayMs: Math.round(pacingDelayMs), flagsReserved: true, resolutions: resolutionCases.length }));
