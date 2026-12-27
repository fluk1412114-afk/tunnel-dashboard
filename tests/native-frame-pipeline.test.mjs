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
const frameHeader = (width, height, sequence, payloadBytes) => {
  const header = Buffer.alloc(48);
  header.writeUInt32LE(0x31444654, 0);
  header.writeUInt32LE(1, 4);
  header.writeUInt32LE(width, 8);
  header.writeUInt32LE(height, 12);
  header.writeUInt32LE(payloadBytes, 16);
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
console.log(JSON.stringify({ pass: true, checks: 6, ipcPacingDelayMs: Math.round(pacingDelayMs) }));
