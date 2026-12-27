import test from 'node:test';
import assert from 'node:assert/strict';
import { startBloodControlWorker } from './blood-control-ipc.mjs';
import { fileURLToPath } from 'node:url';

const WORKER = fileURLToPath(new URL('../experiments/blood-computer-control/td-blood-control-v2.exe', import.meta.url));

test('starts the v2 worker and passes provenance', async () => {
  const worker = await startBloodControlWorker({ executable: WORKER, startupTimeoutMs: 8000 });
  assert.ok(worker.pid > 0);
  assert.equal(worker.provenance.ok, true);
  assert.equal(worker.failurePolicy, 'fail_closed');
  await worker.close();
});

test('fails closed when the worker exits mid-session', async () => {
  const worker = await startBloodControlWorker({ executable: WORKER, startupTimeoutMs: 8000 });
  const first = await worker.mouseMove(100, 100);
  assert.equal(first.status, 0, 'first call should succeed');
  assert.equal(first.flags, 1, 'tagged input is echoed back');

  // Terminate the worker the way an OS crash or kill would.
  worker.killForTest = true;
  process.kill(worker.pid, 'SIGKILL');
  await new Promise(resolve => setTimeout(resolve, 300));

  await assert.rejects(worker.mouseMove(200, 200), /provenance|not running|invalid-pid|no such process/i);
});
