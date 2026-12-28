import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { startBloodControlWorker } from './blood-control-ipc.mjs';
import { fileURLToPath } from 'node:url';

const WORKER = fileURLToPath(new URL('../experiments/blood-computer-control/td-blood-control-v2.exe', import.meta.url));

async function isolatedPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function startIsolatedWorker() {
  return startBloodControlWorker({ executable: WORKER, port: await isolatedPort(), startupTimeoutMs: 8000 });
}

test('starts the v2 worker and passes provenance on an isolated port', async () => {
  const worker = await startIsolatedWorker();
  try {
    assert.ok(worker.pid > 0);
    assert.equal(worker.provenance.ok, true);
    assert.equal(worker.failurePolicy, 'fail_closed');
  } finally {
    await worker.close();
  }
});

test('fails closed when the isolated worker exits mid-session', async () => {
  const worker = await startIsolatedWorker();
  try {
    const first = await worker.mouseMove(100, 100);
    assert.equal(first.status, 0, 'first call should succeed');
    assert.equal(first.flags, 1, 'tagged input is echoed back');

    // Terminate only the isolated test worker; the installed TD worker is untouched.
    worker.killForTest = true;
    process.kill(worker.pid, 'SIGKILL');
    await new Promise(resolve => setTimeout(resolve, 300));

    await assert.rejects(worker.mouseMove(200, 200), /provenance|not running|invalid-pid|no such process/i);
  } finally {
    await worker.close().catch(() => {});
  }
});