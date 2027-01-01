import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBloodCorePersistentClient } from './blood-core-persistent-client.mjs';

const executable = process.env.TD_BLOOD_CORE_PERSISTENT_EXE;
if (!executable) {
  test('Blood Core persistent worker integration (set TD_BLOOD_CORE_PERSISTENT_EXE)', { skip: 'isolated Blood persistent binary not supplied' }, () => {});
} else {
  test('persistent worker serves multiple framed requests in one process', async () => {
    const client = createBloodCorePersistentClient({ executable });
    try {
      const hello = await client.hello();
      assert.equal(hello.result, 'td-blood-core-persistent/0.1.0');
      const pid = client.getStats().workerPid;
      assert.ok(Number.isInteger(pid) && pid > 0);
      for (let i = 0; i < 40; i++) assert.equal((await client.health()).result, 'ready');
      assert.equal(client.getStats().workerPid, pid, 'worker PID must remain stable across requests');
      assert.equal(client.getStats().restartCount, 0);
    } finally {
      await client.close();
    }
  });

  test('FIFO queue handles concurrent callers and preserves response correlation', async () => {
    const client = createBloodCorePersistentClient({ executable, maxQueueLength: 256 });
    try {
      const pending = Array.from({ length: 180 }, (_, index) =>
        client.transition({ state: 'queued', event: index % 2 ? 'start' : 'cancel' }));
      const responses = await Promise.all(pending);
      assert.equal(responses.length, 180);
      for (let i = 0; i < responses.length; i++) {
        assert.equal(responses[i].request_id, pending[i].requestId);
        assert.equal(responses[i].result, i % 2 ? 'running' : 'cancelled');
      }
      assert.equal(client.getStats().queued, 0);
      assert.equal(client.getStats().inFlight, 0);
    } finally {
      await client.close();
    }
  });

  test('queue admission is bounded and queued requests can be cancelled', async () => {
    const client = createBloodCorePersistentClient({ executable, maxQueueLength: 3 });
    try {
      const first = client.health();
      const cancelled = client.health();
      const third = client.health();
      await assert.rejects(client.health(), error => error.code === 'QUEUE_FULL');
      assert.equal(client.cancel(cancelled.requestId), true);
      await assert.rejects(cancelled, error => error.name === 'AbortError');
      assert.equal((await first).result, 'ready');
      assert.equal((await third).result, 'ready');
    } finally {
      await client.close();
    }
  });

  test('worker crash rejects the uncertain request and restarts for queued work', async () => {
    const client = createBloodCorePersistentClient({ executable, maxQueueLength: 128, restartBackoffMs: 20 });
    try {
      assert.equal((await client.health()).result, 'ready');
      const originalPid = client.getStats().workerPid;
      const requests = Array.from({ length: 30 }, () => client.health());
      await new Promise(resolve => setImmediate(resolve));
      process.kill(originalPid);
      const outcomes = await Promise.allSettled(requests);
      const recovered = outcomes.filter(result => result.status === 'fulfilled');
      assert.ok(recovered.length > 0, 'queued requests should be served after worker restart');
      assert.ok(recovered.every(result => result.value.result === 'ready'));
      assert.ok(outcomes.some(result => result.status === 'rejected') || recovered.length === requests.length,
        'a request may complete before the crash, but an uncertain in-flight request must not be replayed');
      assert.ok(client.getStats().restartCount >= 1);
    } finally {
      await client.close();
    }
  });

  test('1000-request persistent soak completes without worker churn', async () => {
    const client = createBloodCorePersistentClient({ executable, maxQueueLength: 32, requestTimeoutMs: 10000 });
    const started = performance.now();
    try {
      const firstPid = (await client.health(), client.getStats().workerPid);
      for (let i = 0; i < 1000; i++) {
        const response = await client.transition({
          state: i % 3 === 0 ? 'queued' : 'running',
          event: i % 3 === 0 ? 'start' : (i % 3 === 1 ? 'complete' : 'cancel'),
          nowMs: i,
          deadlineMs: 0,
        });
        assert.ok(['running', 'completed', 'cancelled'].includes(response.result));
      }
      const elapsedMs = performance.now() - started;
      assert.equal(client.getStats().workerPid, firstPid);
      assert.equal(client.getStats().restartCount, 0);
      console.log(`Blood persistent soak: 1000 requests in ${elapsedMs.toFixed(2)} ms; ${(1000 / (elapsedMs / 1000)).toFixed(1)} req/s`);
    } finally {
      await client.close();
    }
  });

  const delayedWorkerSource = "const readline=require('node:readline');const rl=readline.createInterface({input:process.stdin});rl.on('line',line=>{const q=JSON.parse(line);setTimeout(()=>process.stdout.write(JSON.stringify({version:1,request_id:q.request_id,status:'ok',result:'ready',error_code:''})+'\\n'),300);});";

  test('in-flight cancellation terminates the uncertain worker without leaving a child', async () => {
    const client = createBloodCorePersistentClient({ executable: process.execPath, args: ['-e', delayedWorkerSource], requestTimeoutMs: 2000 });
    const pending = client.health();
    await new Promise(resolve => setImmediate(resolve));
    const pid = client.getStats().workerPid;
    assert.ok(pid > 0);
    assert.equal(client.cancel(pending.requestId), true);
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(client.getStats().workerPid, null);
    await delay(30);
    assert.throws(() => process.kill(pid, 0), /ESRCH|process not found|not found/i);
  });

  test('in-flight timeout terminates the worker and fails closed', async () => {
    const client = createBloodCorePersistentClient({ executable: process.execPath, args: ['-e', delayedWorkerSource], requestTimeoutMs: 40 });
    const pending = client.health();
    await assert.rejects(pending, /Blood Core request timeout/);
    assert.equal(client.getStats().workerPid, null);
    assert.equal(client.getStats().inFlight, 0);
  });

  test('empty, malformed, oversized and truncated frames fail closed', () => {
    const cases = [
      { name: 'empty', input: '\n' },
      { name: 'malformed', input: '{not-json}\n' },
      { name: 'oversized', input: 'x'.repeat(4097) + '\n' },
      { name: 'truncated', input: '{"version":1' },
    ];
    for (const item of cases) {
      const result = spawnSync(executable, [], { input: item.input, encoding: 'utf8', windowsHide: true, timeout: 3000 });
      assert.notEqual(result.status, 0, `${item.name} frame should terminate the worker`);
    }
  });

  test('invalid local fields and frame limits reject before queue admission', async () => {
    const client = createBloodCorePersistentClient({ executable });
    try {
      await assert.rejects(client.transition({ state: 'x'.repeat(129), event: 'start' }), /128 UTF-8 bytes/);
      await assert.rejects(client.transition({ state: 'queued', event: 'start', nowMs: -1 }), /non-negative safe integers/);
    } finally {
      await client.close();
    }
  });
}
