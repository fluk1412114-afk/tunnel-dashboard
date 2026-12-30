import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { startNativeCaptureIpc } from './native-capture-ipc.mjs';

const QPC = 10000000n;

function header(width, height, sequence, payloadBytes) {
  const h = Buffer.alloc(48);
  h.writeUInt32LE(0x31444654, 0);
  h.writeUInt32LE(1, 4);
  h.writeUInt32LE(width, 8);
  h.writeUInt32LE(height, 12);
  h.writeUInt32LE(payloadBytes, 16);
  h.writeUInt32LE(0, 20);
  h.writeBigUInt64LE(BigInt(sequence), 24);
  h.writeBigUInt64LE(BigInt(sequence) * 1000n, 32);
  h.writeBigUInt64LE(QPC, 40);
  return h;
}

const open = port => new Promise((resolve, reject) => {
  const socket = connect(port, '127.0.0.1', () => resolve(socket));
  socket.once('error', reject);
});

const write = (socket, payload) => new Promise((resolve, reject) => {
  socket.write(payload, error => (error ? reject(error) : resolve()));
});

const wait = async condition => {
  const deadline = Date.now() + 1000;
  while (!condition() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
};

// 1. Invalid width/height are rejected.
{
  const seen = [];
  const errors = [];
  const ipc = await startNativeCaptureIpc({ port: 0, idleTimeoutMs: 1000, onError: e => errors.push(e.message), onFrame: f => seen.push(f) });
  const sock = await open(ipc.address.port);
  sock.on('error', () => {});
  const pixels = Buffer.alloc(4);
  await write(sock, Buffer.concat([header(0, 2, 1, 4), pixels]));
  await wait(() => errors.length > 0);
  assert.match(errors[0] || '', /Invalid native capture frame dimensions or payload size/);
  sock.destroy();
  await ipc.close();
}

// 2. Payload size mismatch is rejected.
{
  const errors = [];
  const ipc = await startNativeCaptureIpc({ port: 0, idleTimeoutMs: 1000, onError: e => errors.push(e.message), onFrame: () => {} });
  const sock = await open(ipc.address.port);
  sock.on('error', () => {});
  const pixels = Buffer.alloc(4);
  await write(sock, Buffer.concat([header(2, 2, 1, 4), pixels])); // claims 2x2 but payload for 1 pixel
  await wait(() => errors.length > 0);
  assert.match(errors[0] || '', /Invalid native capture frame dimensions or payload size/);
  sock.destroy();
  await ipc.close();
}

// 3. Truncated frame (declared size larger than sent) is rejected.
{
  const errors = [];
  const ipc = await startNativeCaptureIpc({ port: 0, idleTimeoutMs: 1000, onError: e => errors.push(e.message), onFrame: () => {} });
  const sock = await open(ipc.address.port);
  sock.on('error', () => {});
  const pixels = Buffer.alloc(4);
  await write(sock, Buffer.concat([header(2, 2, 1, 16), pixels]));
  sock.end();
  await wait(() => errors.length > 0);
  assert.match(errors[0] || '', /Truncated native capture stream/);
  await ipc.close();
}

// 4. Resolution changes across frames within one session are accepted.
{
  const seen = [];
  const errors = [];
  const ipc = await startNativeCaptureIpc({ port: 0, idleTimeoutMs: 1000, onError: e => errors.push(e.message), onFrame: f => seen.push({ w: f.width, h: f.height, seq: Number(f.sequence) }) });
  const sock = await open(ipc.address.port);
  sock.on('error', () => {});
  const p1 = Buffer.alloc(2 * 2 * 4, 1);
  await write(sock, Buffer.concat([header(2, 2, 1, p1.length), p1]));
  await wait(() => seen.length >= 1);
  const p2 = Buffer.alloc(4 * 1 * 4, 2);
  await write(sock, Buffer.concat([header(4, 1, 2, p2.length), p2]));
  await wait(() => seen.length >= 2);
  const p3 = Buffer.alloc(1 * 4 * 4, 3);
  await write(sock, Buffer.concat([header(1, 4, 3, p3.length), p3]));
  await wait(() => seen.length >= 3);
  sock.end();
  assert.equal(errors.length, 0, errors.join('; '));
  assert.deepEqual(seen.map(f => `${f.w}x${f.h}`), ['2x2', '4x1', '1x4']);
  await ipc.close();
}

// 5. Portrait/landscape switch keeps dimensions.
{
  const seen = [];
  const errors = [];
  const ipc = await startNativeCaptureIpc({ port: 0, idleTimeoutMs: 1000, onError: e => errors.push(e.message), onFrame: f => seen.push(`${f.width}x${f.height}`) });
  const sock = await open(ipc.address.port);
  sock.on('error', () => {});
  const a = Buffer.alloc(1080 * 1920 * 4, 5);
  await write(sock, Buffer.concat([header(1080, 1920, 1, a.length), a]));
  await wait(() => seen.length >= 1);
  const b = Buffer.alloc(1920 * 1080 * 4, 6);
  await write(sock, Buffer.concat([header(1920, 1080, 2, b.length), b]));
  await wait(() => seen.length >= 2);
  sock.end();
  assert.equal(errors.length, 0, errors.join('; '));
  assert.deepEqual(seen, ['1080x1920', '1920x1080']);
  await ipc.close();
}

// 6. Worker restart after resolution change: close then reopen binds again.
{
  const ipc1 = await startNativeCaptureIpc({ port: 0, idleTimeoutMs: 1000, onError: () => {}, onFrame: () => {} });
  const port = ipc1.address.port;
  const sock = await open(port);
  sock.on('error', () => {});
  const p = Buffer.alloc(2 * 2 * 4, 1);
  await write(sock, Buffer.concat([header(2, 2, 1, p.length), p]));
  sock.destroy();
  await ipc1.close();
  const ipc2 = await startNativeCaptureIpc({ port, idleTimeoutMs: 1000, onError: () => {}, onFrame: f => {} });
  const sock2 = await open(port);
  sock2.on('error', () => {});
  const p2 = Buffer.alloc(4 * 4 * 4, 2);
  await write(sock2, Buffer.concat([header(4, 4, 1, p2.length), p2]));
  sock2.destroy();
  await ipc2.close();
}

console.log(JSON.stringify({ pass: true, cases: 6 }));
