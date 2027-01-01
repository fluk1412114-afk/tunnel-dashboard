import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBloodCoreClient } from './blood-core-client.mjs';

const executable = process.env.TD_BLOOD_CORE_EXE;
if (!executable) {
  test('Blood Core binary integration (set TD_BLOOD_CORE_EXE)', { skip: 'isolated Blood binary not supplied' }, () => {});
} else {
  const client = createBloodCoreClient({ executable });
  test('hello and health expose the versioned service contract', async () => {
    const hello = await client.hello();
    assert.equal(hello.result, 'td-blood-core/0.1.0');
    assert.equal((await client.health()).result, 'ready');
  });
  test('deterministic job transition contract', async () => {
    assert.equal((await client.transition({ state: 'queued', event: 'start' })).result, 'running');
    assert.equal((await client.transition({ state: 'running', event: 'complete' })).result, 'completed');
    assert.equal((await client.cancel({ state: 'running' })).result, 'cancelled');
  });
  test('deadline and terminal state semantics', async () => {
    assert.equal((await client.transition({ state: 'running', event: 'noop', nowMs: 50, deadlineMs: 50 })).result, 'timeout');
    assert.equal((await client.transition({ state: 'completed', event: 'noop', nowMs: 50, deadlineMs: 50 })).result, 'completed');
  });
  test('Blood matches the Node shadow reference across state/deadline fixtures', async () => {
    const terminal = new Set(['completed', 'failed', 'cancelled', 'timeout']);
    const reference = (state, event, nowMs, deadlineMs) => deadlineMs > 0 && nowMs >= deadlineMs && !terminal.has(state) ? 'timeout' : state === 'queued' && event === 'start' ? 'running' : state === 'running' && event === 'complete' ? 'completed' : state === 'running' && event === 'fail' ? 'failed' : ['queued', 'running'].includes(state) && event === 'cancel' ? 'cancelled' : state;
    const fixtures = [
      ['queued','start',0,0], ['queued','cancel',0,0], ['queued','noop',9,10], ['queued','noop',10,10],
      ['running','complete',0,0], ['running','fail',0,0], ['running','cancel',0,0], ['running','noop',10,9],
      ['completed','noop',100,1], ['failed','start',100,1], ['cancelled','complete',100,1], ['timeout','start',100,1],
      ['unknown','start',0,0], ['running','noop',0,0], ['queued','start',999,1000], ['running','cancel',999,1000]
    ];
    for (const [state,event,nowMs,deadlineMs] of fixtures) {
      const actual = await client.transition({ state, event, nowMs, deadlineMs });
      assert.equal(actual.result, reference(state,event,nowMs,deadlineMs), JSON.stringify({state,event,nowMs,deadlineMs}));
    }
  });
  test('invalid local fields and response limits are rejected before spawning', async () => {
    assert.throws(() => createBloodCoreClient({ executable, maxResponseBytes: 5000 }), /response limit/);
    await assert.rejects(() => client.transition({ state: 7, event: 'start' }), /state must be a string/);
    await assert.rejects(() => client.transition({ state: 'queued', event: 'start', nowMs: -1 }), /non-negative safe integer/);
    await assert.rejects(() => client.transition({ state: 'x'.repeat(129), event: 'start' }), /128 bytes/);
  });
  test('service fails closed on oversized raw input and rejects unsupported versions', () => {
    const oversized = spawnSync(executable, [], { input: 'x'.repeat(5000), encoding: 'utf8', windowsHide: true, timeout: 2000 });
    assert.notEqual(oversized.status, 0);
    const unsupported = spawnSync(executable, [], { input: JSON.stringify({ version: 2, request_id: 'probe', operation: 'health', state: '', event: '', now_ms: 0, deadline_ms: 0 }), encoding: 'utf8', windowsHide: true, timeout: 2000 });
    assert.equal(unsupported.status, 0);
    assert.equal(JSON.parse(unsupported.stdout).error_code, 'unsupported_version');
  });
  test('shutdown is acknowledged and the service returns bounded output', async () => {
    assert.equal((await client.shutdown()).result, 'shutdown_acknowledged');
  });
}
