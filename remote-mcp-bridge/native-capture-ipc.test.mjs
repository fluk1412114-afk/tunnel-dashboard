import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { startNativeCaptureIpc } from './native-capture-ipc.mjs';

const WIDTH = 4;
const HEIGHT = 2;
const QPC = 10000000n;

function makeFrame(sequence, fill, flags = 0) {
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 4, fill);
  const header = Buffer.alloc(48);
  header.writeUInt32LE(0x31444654, 0);
  header.writeUInt32LE(1, 4);
  header.writeUInt32LE(WIDTH, 8);
  header.writeUInt32LE(HEIGHT, 12);
  header.writeUInt32LE(pixels.length, 16);
  header.writeUInt32LE(flags, 20);
  header.writeBigUInt64LE(BigInt(sequence), 24);
  header.writeBigUInt64LE(BigInt(sequence) * 1000n, 32);
  header.writeBigUInt64LE(QPC, 40);
  return Buffer.concat([header, pixels]);
}

const seen = [];
const errors = [];
const ipc = await startNativeCaptureIpc({
  port: 0,
  idleTimeoutMs: 1000,
  onError: error => errors.push(error.message),
  onFrame: frame => seen.push({ sequence: frame.sequence, width: frame.width, height: frame.height, first: frame.pixels[0], buffer: frame.pixels })
});

const open = () => new Promise((resolve, reject) => {
  const socket = connect(ipc.address.port, '127.0.0.1', () => resolve(socket));
  socket.once('error', reject);
});

const write = (socket, payload) => new Promise((resolve, reject) => {
  socket.write(payload, error => (error ? reject(error) : resolve()));
});

const waitFor = async condition => {
  const deadline = Date.now() + 1000;
  while (!condition() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
};

try {
  const session = await open();
  session.on('error', () => {});
  await write(session, makeFrame(1, 1));
  await waitFor(() => seen.length >= 1);
  await write(session, makeFrame(2, 2, 0xdeadbeef));
  await waitFor(() => seen.length >= 2);
  session.end();

  assert.equal(seen.length, 2);
  assert.equal(seen[0].sequence, 1n);
  assert.equal(seen[1].sequence, 2n);
  assert.equal(seen[0].width, WIDTH);
  assert.equal(seen[0].height, HEIGHT);
  assert.equal(seen[0].buffer.length, WIDTH * HEIGHT * 4);
  assert.equal(seen[0].first, 1);
  assert.equal(seen[1].first, 2);
  assert.equal(seen[0].buffer, seen[1].buffer, 'payload buffer should be reused across frames');
  assert.equal(errors.length, 0, errors.join('; '));

  const bad = await open();
  bad.on('error', () => {});
  await write(bad, makeFrame(4, 3));
  bad.end();
  await waitFor(() => errors.length > 0);
  assert.match(errors[0] || '', /Non-contiguous frame sequence/);
  assert.equal(ipc.snapshot().protocolErrors, 1);
} finally {
  await ipc.close();
}

console.log(JSON.stringify({ pass: true, frames: seen.length, protocolErrors: ipc.snapshot().protocolErrors }));
