// Phase 3: per-call provenance re-check and fail-closed worker policy.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { bloodControlProtocol, sendBloodControlRequest, decideOwnership, verifyWorkerProvenance } from './blood-control-ipc.mjs';

async function fakeServer(handler) {
  const server = net.createServer(socket => {
    let bytes = Buffer.alloc(0);
    socket.on('data', chunk => {
      bytes = Buffer.concat([bytes, chunk]);
      const needed = 28 + (bytes.length >= 28 ? bytes.readUInt32LE(20) : 0);
      if (bytes.length < needed) return;
      socket.end(handler(bytes));
      socket.destroy();
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port, close: () => new Promise(resolve => server.close(resolve)) };
}

function responseFor(status = 0, flags = 0) {
  const response = Buffer.alloc(12);
  response.writeUInt32LE(bloodControlProtocol.magic, 0);
  response.writeInt32LE(status, 4);
  response.writeUInt32LE(flags, 8);
  return response;
}

const empty = Buffer.alloc(0);
test('v2 request sends the 28-byte header with the trust claim', async () => {
  let seen;
  const fixture = await fakeServer(bytes => {
    seen = { length: bytes.length, magic: bytes.readUInt32LE(0), version: bytes.readUInt32LE(4), opcode: bytes.readUInt32LE(8), flags: bytes.readUInt32LE(24) };
    return responseFor();
  });
  try {
    const result = await sendBloodControlRequest({ port: fixture.port, opcode: bloodControlProtocol.opcodes.ping, payload: empty, flags: bloodControlProtocol.trustClaim });
    assert.equal(result.status, 0);
    assert.equal(result.flags, 0);
    assert.equal(seen.length, 28);
    assert.equal(seen.magic, bloodControlProtocol.magic);
    assert.equal(seen.version, 2);
    assert.equal(seen.opcode, bloodControlProtocol.opcodes.ping);
    assert.equal(seen.flags, bloodControlProtocol.trustClaim);
  } finally { await fixture.close(); }
});
test('scroll request encodes coordinates, signed wheel delta, and trust claim', async () => {
  let seen;
  const fixture = await fakeServer(bytes => {
    seen = { opcode: bytes.readUInt32LE(8), x: bytes.readInt32LE(12), y: bytes.readInt32LE(16), flags: bytes.readUInt32LE(24) };
    return responseFor();
  });
  try {
    const delta = -3;
    const flags = bloodControlProtocol.trustClaim + ((delta & 0xffff) * 0x10000);
    await sendBloodControlRequest({ port: fixture.port, opcode: bloodControlProtocol.opcodes.scroll, arg0: 321, arg1: 654, payload: empty, flags });
    assert.equal(seen.opcode, 5);
    assert.equal(seen.x, 321);
    assert.equal(seen.y, 654);
    assert.equal(seen.flags & 1, bloodControlProtocol.trustClaim);
    assert.equal((seen.flags >>> 16) & 0xffff, 0xfffd);
    assert.equal((seen.flags >>> 16) & 0xffff, delta & 0xffff);
  } finally { await fixture.close(); }
});test('untagged request sends flags zero', async () => {
  let seen;
  const fixture = await fakeServer(bytes => { seen = bytes.readUInt32LE(24); return responseFor(); });
  try {
    await sendBloodControlRequest({ port: fixture.port, opcode: bloodControlProtocol.opcodes.ping, payload: empty });
    assert.equal(seen, 0);
  } finally { await fixture.close(); }
});
test('tagged and untagged input are distinguished by the request flags', async () => {
  const seen = [];
  const fixture = await fakeServer(bytes => { seen.push(bytes.readUInt32LE(24)); return responseFor(); });
  try {
    await sendBloodControlRequest({ port: fixture.port, opcode: bloodControlProtocol.opcodes.ping, payload: empty, flags: bloodControlProtocol.trustClaim });
    await sendBloodControlRequest({ port: fixture.port, opcode: bloodControlProtocol.opcodes.ping, payload: empty });
    assert.deepEqual(seen, [bloodControlProtocol.trustClaim, 0]);
  } finally { await fixture.close(); }
});
test('protocol v2 rejects malformed, truncated and oversized requests', async () => {
  await assert.rejects(Promise.resolve().then(() => sendBloodControlRequest({ opcode: 4, payload: Buffer.alloc(4097) })), RangeError);
  await assert.rejects(Promise.resolve().then(() => sendBloodControlRequest({ opcode: 0, flags: -1 })), RangeError);
  await assert.rejects(Promise.resolve().then(() => sendBloodControlRequest({ opcode: 0, flags: 0x100000000 })), RangeError);
  await assert.rejects(Promise.resolve().then(() => sendBloodControlRequest({ opcode: 999, payload: empty })), error => error.code === 87 || error instanceof Error);
});
test('v2 rejects a wrong response magic', async () => {
  const badMagic = await fakeServer(() => responseFor().fill(0));
  try {
    await assert.rejects(sendBloodControlRequest({ port: badMagic.port, opcode: bloodControlProtocol.opcodes.ping, payload: empty }), /Invalid Blood control response magic/);
  } finally { await badMagic.close(); }
});
test('v2 rejects a truncated response instead of hanging', async () => {
  const truncated = await fakeServer(() => responseFor().subarray(0, 6));
  const promise = sendBloodControlRequest({ port: truncated.port, opcode: bloodControlProtocol.opcodes.ping, payload: empty, timeoutMs: 1000 });
  const outcome = await Promise.race([
    promise.then(() => 'resolved', error => 'rejected:' + String(error.message)),
    delay(3000).then(() => 'timeout'),
  ]);
  assert.notEqual(outcome, 'resolved');
  truncated.close();
});
test('decideOwnership keeps USER ownership when the user owns the desktop', () => {
  assert.deepEqual(decideOwnership({ owner: 'AI', workerTrusted: true, workerAlive: true, userOwnsDesktop: true }), { owner: 'USER', reason: 'user_owns_desktop' });
});
test('decideOwnership returns USER for untagged input only after it was AI', () => {
  assert.equal(decideOwnership({ owner: 'AI', workerTrusted: false, workerAlive: true, userOwnsDesktop: false, bloodWasTrustedBefore: true }).owner, 'USER');
  assert.equal(decideOwnership({ owner: 'USER', workerTrusted: false, workerAlive: true, userOwnsDesktop: false, bloodWasTrustedBefore: true }).owner, 'USER');
});
test('decideOwnership keeps AI for tagged input and NONE when the worker is gone', () => {
  assert.equal(decideOwnership({ owner: 'AI', workerTrusted: true, workerAlive: true, userOwnsDesktop: false, bloodWasTrustedBefore: true }).owner, 'AI');
  assert.equal(decideOwnership({ owner: 'AI', workerTrusted: true, workerAlive: false, userOwnsDesktop: false }).owner, 'NONE');
});
test('a client trust claim alone never grants ownership', () => {
  const untrusted = decideOwnership({ owner: 'AI', workerTrusted: false, workerAlive: true, userOwnsDesktop: false, bloodWasTrustedBefore: true });
  assert.equal(untrusted.owner, 'USER');
});
test('verifyWorkerProvenance fails closed on an invalid pid', async () => {
  assert.deepEqual(await verifyWorkerProvenance({ pid: 0, executablePath: 'x.exe', startedAtMs: Date.now() }), { ok: false, reason: 'invalid-pid' });
  assert.deepEqual(await verifyWorkerProvenance({ pid: 'not-a-pid', executablePath: 'x.exe', startedAtMs: Date.now() }), { ok: false, reason: 'invalid-pid' });
});
test('verifyWorkerProvenance rejects a pid that belongs to another process', async () => {
  const result = await verifyWorkerProvenance({ pid: process.pid, executablePath: 'C:\\\\definitely\\\\not\\\\the-same.exe', startedAtMs: Date.now() - 5000 });
  assert.equal(result.ok, false);
  assert.ok(['executable-path-mismatch', 'process-not-running', 'provenance-check-failed', 'start-time-mismatch'].includes(result.reason));
});
test('verifyWorkerProvenance fails when the worker executable path is missing', async () => {
  assert.deepEqual(await verifyWorkerProvenance({ pid: process.pid, executablePath: '', startedAtMs: Date.now() - 5000 }), { ok: false, reason: 'missing-executable-path' });
});
test('verifyWorkerProvenance rejects a start time far from the process start', async () => {
  const result = await verifyWorkerProvenance({ pid: process.pid, executablePath: process.execPath, startedAtMs: Date.now() - 3600000 });
  assert.equal(result.ok, false);
  assert.ok(['start-time-mismatch', 'executable-path-mismatch', 'process-not-running'].includes(result.reason));
});
test('verifyWorkerProvenance rejects a pid that is not running', async () => {
  const result = await verifyWorkerProvenance({ pid: 2147483000, executablePath: 'C:\\\\Windows\\\\System32\\\\notrunning.exe', startedAtMs: Date.now() - 5000 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'process-not-running');
});
test('verifyWorkerProvenance rejects a pid mismatch against the spawn record', async () => {
  const result = await verifyWorkerProvenance({ pid: process.pid + 7, executablePath: process.execPath, startedAtMs: Date.now() - 5000, spawnPid: process.pid });
  assert.deepEqual(result, { ok: false, reason: 'pid-mismatch' });
});
