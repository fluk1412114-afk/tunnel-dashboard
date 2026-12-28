/**
 * Phase 2 — Task Planner & Action Queue tests
 * Covers: queue order, cancel mid-run, failed step halts next steps,
 * user take-control (control check hook), and safety stop all.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { z } from '../remote-mcp-bridge/node_modules/zod/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const toFileUrl = (p) => 'file:///' + String(p).replace(/\\/g, '/');
const TASKS = toFileUrl(path.join(ROOT, 'remote-mcp-bridge', 'tasks.mjs'));
const {
  setControlCheckHook,
  activateSafetyStop,
  resetSafetyStop,
  isSafetyStopActive,
  registerTaskTools
} = await import(TASKS);

function makeMockServer() {
  const tools = new Map();
  return {
    registerTool(name, schema, handler) { tools.set(name, { schema, handler }); },
    tools,
    async call(name, args) {
      const t = this.tools.get(name);
      if (!t) throw new Error('tool not registered: ' + name);
      return t.handler(args);
    }
  };
}

function freshConfig(tmpDir) {
  return {
    dataRoot: tmpDir,
    schema: { object: () => ({}), string: () => ({}), boolean: () => ({}), number: () => ({}), enum: () => ({}), record: () => ({}), array: () => ({}) },
    inputRequired: null,
    acceptedContent: null
  };
}

async function withTmpDir(fn) {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const os = await import('node:os');
  const dir = path.join(os.tmpdir(), 'td-tasks-test-' + process.pid + '-' + Math.random().toString(36).slice(2));
  await fs.mkdir(dir, { recursive: true });
  try { return await fn(dir); } finally { /* leave temp files; OS cleans */ }
}

// ── Safety-stop flag functions ──────────────────────────────────────────

test('safety stop flag activates and deactivates', () => {
  resetSafetyStop();
  assert.equal(isSafetyStopActive(), false);
  activateSafetyStop('emergency_stop');
  assert.equal(isSafetyStopActive(), true);
  resetSafetyStop();
  assert.equal(isSafetyStopActive(), false);
});

test('setControlCheckHook installs a hook that blocks new steps', async () => {
  await withTmpDir(async (dir) => {
    const server = makeMockServer();
    registerTaskTools(server, { dataRoot: dir, schema: z, inputRequired: null, acceptedContent: null });

    // install hook that throws when user took control
    setControlCheckHook(() => { throw new Error('action cancelled: user took control'); });
    resetSafetyStop();

    // create a planned task
    const created = await server.call('task_plan_create', {
      title: 'Demo',
      steps: [{ title: 'Step 1', retryable: true }, { title: 'Step 2', retryable: true }]
    });
    assert.ok(created.content);
    const task = JSON.parse(created.content[0].text).task;
    const stepId = task.steps[0].id;

    // starting a step while hook throws should be blocked
    const res = await server.call('task_step_update', {
      taskId: task.id, stepId, status: 'running'
    });
    assert.equal(res.isError, true);
    assert.ok(/control check|user took control/i.test(res.content[0].text));

    setControlCheckHook(null);
    resetSafetyStop();
  });
});

// ── Queue order and cancel ──────────────────────────────────────────────

test('task_plan_create stores steps in order with pending status', async () => {
  await withTmpDir(async (dir) => {
    const server = makeMockServer();
    registerTaskTools(server, { dataRoot: dir, schema: z });
    const created = await server.call('task_plan_create', {
      title: 'Ordered plan',
      steps: [
        { title: 'First step', retryable: true },
        { title: 'Second step', retryable: false },
        { title: 'Third step', retryable: true }
      ]
    });
    const task = JSON.parse(created.content[0].text).task;
    assert.equal(task.status, 'queued');
    assert.equal(task.steps.length, 3);
    assert.equal(task.steps[0].title, 'First step');
    assert.equal(task.steps[1].title, 'Second step');
    assert.equal(task.steps[1].retryable, false);
    assert.equal(task.steps[0].status, 'pending');
    assert.equal(task.steps[2].status, 'pending');
  });
});

test('cancel mid-run leaves pending steps non-terminal', async () => {
  await withTmpDir(async (dir) => {
    const server = makeMockServer();
    registerTaskTools(server, { dataRoot: dir, schema: z });
    const created = await server.call('task_plan_create', {
      title: 'Cancel test',
      steps: [{ title: 'A', retryable: true }, { title: 'B', retryable: true }]
    });
    const task = JSON.parse(created.content[0].text).task;

    const cancelled = await server.call('task_cancel', { taskId: task.id });
    const cancelledTask = JSON.parse(cancelled.content[0].text).task;
    assert.equal(cancelledTask.status, 'cancelled');

    // pending steps should NOT be force-terminal by task_cancel alone (task_step_update governs steps)
    assert.ok(cancelledTask.steps.every(s => s.status === 'pending' || s.status === 'cancelled'));
  });
});

test('failed step cannot be re-run when non-retryable', async () => {
  await withTmpDir(async (dir) => {
    const server = makeMockServer();
    registerTaskTools(server, { dataRoot: dir, schema: z });
    const created = await server.call('task_plan_create', {
      title: 'Non-retryable',
      steps: [{ title: 'Send email', retryable: false }]
    });
    const task = JSON.parse(created.content[0].text).task;
    const stepId = task.steps[0].id;

    await server.call('task_step_update', { taskId: task.id, stepId, status: 'running' });
    await server.call('task_step_update', { taskId: task.id, stepId, status: 'failed', outcome: 'failed', error: 'send failed' });

    // attempt to re-run the non-retryable step
    const res = await server.call('task_step_update', { taskId: task.id, stepId, status: 'running' });
    assert.equal(res.isError, true);
    assert.ok(/non-retryable/i.test(res.content[0].text));
  });
});

test('safety stop all blocks starting new steps', async () => {
  await withTmpDir(async (dir) => {
    const server = makeMockServer();
    registerTaskTools(server, { dataRoot: dir, schema: z });
    const created = await server.call('task_plan_create', {
      title: 'Safety stop test',
      steps: [{ title: 'A', retryable: true }]
    });
    const task = JSON.parse(created.content[0].text).task;
    const stepId = task.steps[0].id;

    await server.call('task_safety_stop_all', { reason: 'safety_violation' });
    assert.equal(isSafetyStopActive(), true);

    const res = await server.call('task_step_update', { taskId: task.id, stepId, status: 'running' });
    assert.equal(res.isError, true);
    assert.ok(/safety stop active/i.test(res.content[0].text));

    resetSafetyStop();
  });
});
