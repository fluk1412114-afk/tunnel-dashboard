import assert from 'node:assert/strict';
import test from 'node:test';
import { connect } from 'node:net';
import { startNativeCaptureIpc } from './native-capture-ipc.mjs';

const QPC = 10_000_000n;
const HEADER_BYTES = 48;

function makeHeader({ magic = 0x31444654, version = 1, width = 2, height = 2, payloadBytes = width * height * 4, sequence = 1, qpcFrequency = QPC } = {}) {
  const header = Buffer.alloc(HEADER_BYTES);
  header.writeUInt32LE(magic, 0);
  header.writeUInt32LE(version, 4);
  header.writeUInt32LE(width, 8);
  header.writeUInt32LE(height, 12);
  header.writeUInt32LE(payloadBytes, 16);
  header.writeBigUInt64LE(BigInt(sequence), 24);
  header.writeBigUInt64LE(BigInt(sequence) * 1000n, 32);
  header.writeBigUInt64LE(qpcFrequency, 40);
  return header;
}

function open(port) {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => resolve(socket));
    socket.once('error', reject);
  });
}

function write(socket, bytes) {
  return new Promise((resolve, reject) => socket.write(bytes, error => error ? reject(error) : resolve()));
}

async function waitFor(condition, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(condition(), 'condition was not reached before timeout');
}

async function withIpc(options, run) {
  const errors = [];
  const frames = [];
  const ipc = await startNativeCaptureIpc({
    port: 0,
    idleTimeoutMs: 1000,
    ...options,
    onError: error => errors.push(error.message),
    onFrame: frame => frames.push(frame)
  });
  try {
    await run({ ipc, errors, frames });
  } finally {
    await ipc.close();
  }
}

test('rejects an oversized frame from its header before payload allocation', async () => {
  await withIpc({ maxFrameBytes: 64 }, async ({ ipc, errors }) => {
    const socket = await open(ipc.address.port);
    socket.on('error', () => {});
    await write(socket, makeHeader({ width: 5, height: 4, payloadBytes: 80 }));
    await waitFor(() => errors.length === 1);
    assert.match(errors[0], /Invalid native capture frame dimensions or payload size/);
    assert.equal(ipc.snapshot().frames, 0);
    socket.destroy();
  });
});

test('rejects invalid magic and protocol versions', async t => {
  for (const [name, header] of [
    ['magic', makeHeader({ magic: 0 })],
    ['version', makeHeader({ version: 2 })]
  ]) {
    await t.test(name, async () => {
      await withIpc({}, async ({ ipc, errors }) => {
        const socket = await open(ipc.address.port);
        socket.on('error', () => {});
        await write(socket, header);
        await waitFor(() => errors.length === 1);
        assert.match(errors[0], /Unsupported native capture frame header/);
        socket.destroy();
      });
    });
  }
});

test('rejects a changing QPC frequency within a connection', async () => {
  await withIpc({}, async ({ ipc, errors, frames }) => {
    const socket = await open(ipc.address.port);
    socket.on('error', () => {});
    await write(socket, Buffer.concat([makeHeader(), Buffer.alloc(16, 1)]));
    await waitFor(() => frames.length === 1);
    await write(socket, Buffer.concat([makeHeader({ sequence: 2, qpcFrequency: QPC + 1n }), Buffer.alloc(16, 2)]));
    await waitFor(() => errors.length === 1);
    assert.match(errors[0], /Invalid or changing QPC frequency/);
    assert.equal(frames.length, 1);
    socket.destroy();
  });
});

test('reports a truncated payload when the sender disconnects mid-frame', async () => {
  await withIpc({}, async ({ ipc, errors }) => {
    const socket = await open(ipc.address.port);
    socket.on('error', () => {});
    await write(socket, Buffer.concat([makeHeader(), Buffer.alloc(7)]));
    socket.end();
    await waitFor(() => errors.length === 1);
    assert.match(errors[0], /Truncated native capture stream/);
    assert.equal(ipc.snapshot().frames, 0);
  });
});

test('idle sender times out and releases its connection', async () => {
  await withIpc({ idleTimeoutMs: 50 }, async ({ ipc, errors }) => {
    const socket = await open(ipc.address.port);
    socket.on('error', () => {});
    await waitFor(() => errors.length === 1, 1000);
    assert.match(errors[0], /idle timeout/);
    await waitFor(() => ipc.snapshot().activeClients === 0);
    assert.equal(ipc.snapshot().timeouts, 1);
    socket.destroy();
  });
});
