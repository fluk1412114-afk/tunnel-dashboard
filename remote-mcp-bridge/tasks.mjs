import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { revokeAllApprovals, auditLog } from './safety-gate.mjs';

const MAX_TASKS = 200;
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
const TRANSITIONS = {
  queued: new Set(['running', 'cancelled']),
  running: new Set(['completed', 'failed', 'cancelled']),
  completed: new Set(),
  failed: new Set(),
  cancelled: new Set()
};

// Step statuses
const STEP_TERMINAL = new Set(['completed', 'failed', 'cancelled']);
const STEP_TRANSITIONS = {
  pending:   new Set(['running', 'cancelled']),
  running:   new Set(['completed', 'failed', 'cancelled']),
  completed: new Set(),
  failed:    new Set(),
  cancelled: new Set()
};

// Safety-stop flag; shared across all task instances in this process.
let safetyStopActive = false;
// Optional hook set by the host (e.g. index.mjs) so the task planner can
// verify Control Owner and Generation before every interactive step starts.
let _controlCheckHook = null;

/** Install a function that throws if AI control is not allowed right now.
 *  Signature: () => void  — throw to block, return to allow.
 */
export function setControlCheckHook(fn) {
  _controlCheckHook = typeof fn === 'function' ? fn : null;
}

/** Activate safety-stop: all running tasks will refuse to advance. */
export function activateSafetyStop(reason = 'safety_violation') {
  safetyStopActive = true;
  _safetyStopReason = reason;
}

export function resetSafetyStop() {
  safetyStopActive = false;
  _safetyStopReason = '';
}

export function isSafetyStopActive() {
  return safetyStopActive;
}

let _safetyStopReason = '';

export function registerTaskTools(server, { dataRoot, schema: z, inputRequired, acceptedContent }) {
  const storeFile = path.join(dataRoot, 'tasks.json');
  let cache;
  let writeQueue = Promise.resolve();

  async function load() {
    if (cache) return cache;
    try {
      const parsed = JSON.parse(await fs.readFile(storeFile, 'utf8'));
      cache = Array.isArray(parsed.tasks) ? parsed.tasks.slice(-MAX_TASKS) : [];
    } catch (error) {
      if (error?.code !== 'ENOENT') throw new Error('Unable to read task store: ' + error.message);
      cache = [];
    }
    return cache;
  }

  async function persist() {
    await load();
    writeQueue = writeQueue.then(async () => {
      const snapshot = JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), tasks: cache.slice(-MAX_TASKS) }, null, 2);
      await fs.mkdir(dataRoot, { recursive: true });
      const temporary = storeFile + '.tmp-' + process.pid;
      await fs.writeFile(temporary, snapshot, 'utf8');
      await fs.rename(temporary, storeFile);
    });
    await writeQueue;
  }

  const output = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
  const fail = message => ({ isError: true, content: [{ type: 'text', text: message }] });

  // ── Existing tools (unchanged) ──────────────────────────────────────────

  server.registerTool('task_create', {
    title: 'Create Task',
    description: 'Create a durable TD task record in queued state. This tracks work; it does not execute arbitrary jobs automatically.',
    inputSchema: z.object({
      title: z.string().min(1).max(200),
      description: z.string().max(4000).optional(),
      metadata: z.record(z.string(), z.unknown()).optional()
    })
  }, async ({ title, description = '', metadata = {} }) => {
    try {
      const tasks = await load();
      const now = new Date().toISOString();
      const task = { id: randomUUID(), title: title.trim(), description: description.trim(), status: 'queued', metadata, createdAt: now, updatedAt: now, history: [{ status: 'queued', at: now }] };
      tasks.push(task);
      if (tasks.length > MAX_TASKS) tasks.splice(0, tasks.length - MAX_TASKS);
      await persist();
      return output({ task });
    } catch (error) { return fail(error.message); }
  });

  server.registerTool('task_list', {
    title: 'List Tasks',
    description: 'List recent TD tasks, optionally filtered by status.',
    inputSchema: z.object({ status: z.enum(['queued', 'running', 'completed', 'failed', 'cancelled']).optional(), limit: z.number().int().min(1).max(100).default(20) })
  }, async ({ status, limit }) => {
    try {
      const tasks = await load();
      const filtered = tasks.filter(task => !status || task.status === status).slice(-limit).reverse();
      return output({ tasks: filtered, total: tasks.length });
    } catch (error) { return fail(error.message); }
  });

  server.registerTool('task_get', {
    title: 'Get Task',
    description: 'Get a TD task by its ID.',
    inputSchema: z.object({ taskId: z.string().uuid() })
  }, async ({ taskId }) => {
    try {
      const task = (await load()).find(item => item.id === taskId);
      return task ? output({ task }) : fail('Task not found.');
    } catch (error) { return fail(error.message); }
  });

  server.registerTool('task_update', {
    title: 'Update Task',
    description: 'Move a task through queued, running, completed, failed, or cancelled states and optionally update its progress summary.',
    inputSchema: z.object({ taskId: z.string().uuid(), status: z.enum(['running', 'completed', 'failed', 'cancelled']), summary: z.string().max(2000).optional(), error: z.string().max(2000).optional() })
  }, async ({ taskId, status, summary, error: taskError }) => {
    try {
      const tasks = await load();
      const task = tasks.find(item => item.id === taskId);
      if (!task) return fail('Task not found.');
      if (!TRANSITIONS[task.status]?.has(status)) return fail(`Invalid task transition: ${task.status} -> ${status}`);
      const now = new Date().toISOString();
      task.status = status;
      task.updatedAt = now;
      if (summary !== undefined) task.summary = summary;
      if (taskError !== undefined) task.error = taskError;
      if (TERMINAL.has(status)) task.finishedAt = now;
      task.history.push({ status, at: now, ...(summary ? { summary } : {}) });
      task.history = task.history.slice(-30);
      await persist();
      return output({ task });
    } catch (err) { return fail(err.message); }
  });

  server.registerTool('task_cancel', {
    title: 'Cancel Task',
    description: 'Cancel a queued or running TD task record. This does not terminate an external process.',
    inputSchema: z.object({ taskId: z.string().uuid() })
  }, async ({ taskId }) => {
    try {
      const tasks = await load();
      const task = tasks.find(item => item.id === taskId);
      if (!task) return fail('Task not found.');
      if (!TRANSITIONS[task.status]?.has('cancelled')) return fail('Task is already terminal.');
      const now = new Date().toISOString();
      task.status = 'cancelled';
      task.updatedAt = now;
      task.finishedAt = now;
      task.history.push({ status: 'cancelled', at: now });
      task.history = task.history.slice(-30);
      await persist();
      return output({ task });
    } catch (error) { return fail(error.message); }
  });

  // ── Phase 2: new tools ──────────────────────────────────────────────────

  /**
   * task_plan_create — create a task with a full ordered step list.
   *
   * Each step has:
   *   id          auto-assigned UUID
   *   title       required, short label
   *   status      starts 'pending'
   *   retryable   if false, never retry on failure (send/pay/delete)
   *   precondition  optional human-readable guard description
   *   postCheck     optional human-readable success criterion
   *   progress    0-100, updated externally
   *   history     per-step status log
   */
  server.registerTool('task_plan_create', {
    title: 'Create Planned Task',
    description: 'Create a TD task with an ordered list of steps. Each step has optional precondition and postCheck guards. Use this for multi-step automation where each action must be verified before proceeding.',
    inputSchema: z.object({
      title: z.string().min(1).max(200),
      description: z.string().max(4000).optional(),
      metadata: z.record(z.string(), z.unknown()).optional(),
      steps: z.array(z.object({
        title: z.string().min(1).max(200),
        retryable: z.boolean().default(true),
        precondition: z.string().max(1000).optional(),
        postCheck: z.string().max(1000).optional()
      })).min(1).max(100)
    })
  }, async ({ title, description = '', metadata = {}, steps }) => {
    try {
      const tasks = await load();
      const now = new Date().toISOString();
      const builtSteps = steps.map(s => ({
        id: randomUUID(),
        title: s.title.trim(),
        status: 'pending',
        retryable: s.retryable !== false,
        precondition: s.precondition || null,
        postCheck: s.postCheck || null,
        progress: 0,
        startedAt: null,
        finishedAt: null,
        error: null,
        outcome: null,
        history: [{ status: 'pending', at: now }]
      }));
      const task = {
        id: randomUUID(),
        title: title.trim(),
        description: description.trim(),
        status: 'queued',
        metadata,
        steps: builtSteps,
        currentStepIndex: 0,
        createdAt: now,
        updatedAt: now,
        history: [{ status: 'queued', at: now }]
      };
      tasks.push(task);
      if (tasks.length > MAX_TASKS) tasks.splice(0, tasks.length - MAX_TASKS);
      await persist();
      return output({ task });
    } catch (error) { return fail(error.message); }
  });

  /**
   * task_step_update — advance a step's status, check control ownership,
   * block safety-stopped tasks, and prevent non-idempotent retries.
   */
  server.registerTool('task_step_update', {
    title: 'Update Task Step',
    description: 'Advance a step within a planned task. Checks safety-stop, control owner and generation before marking a step as running. Non-retryable steps cannot be retried after failure.',
    inputSchema: z.object({
      taskId: z.string().uuid(),
      stepId: z.string().uuid(),
      status: z.enum(['running', 'completed', 'failed', 'cancelled']),
      progress: z.number().int().min(0).max(100).optional(),
      outcome: z.enum(['success_verified', 'success_unverified', 'failed', 'timeout', 'cancelled', 'recovery_required']).optional(),
      error: z.string().max(2000).optional(),
      summary: z.string().max(2000).optional()
    })
  }, async ({ taskId, stepId, status, progress, outcome, error: stepError, summary }) => {
    try {
      const tasks = await load();
      const task = tasks.find(t => t.id === taskId);
      if (!task) return fail('Task not found.');
      if (!task.steps || !Array.isArray(task.steps)) return fail('Task has no step plan. Use task_plan_create to create a planned task.');

      const stepIndex = task.steps.findIndex(s => s.id === stepId);
      if (stepIndex === -1) return fail('Step not found.');
      const step = task.steps[stepIndex];

      // Safety-stop check: refuse to start a new step when halted.
      if (safetyStopActive && status === 'running') {
        return fail(`Safety stop active (${_safetyStopReason}): cannot start step "${step.title}".`);
      }

      // Control-owner / generation guard before any interactive step starts.
      if (status === 'running' && _controlCheckHook) {
        try {
          _controlCheckHook();
        } catch (hookErr) {
          // Propagate the user-took-control error as a task cancellation.
          const now = new Date().toISOString();
          step.status = 'cancelled';
          step.finishedAt = now;
          step.error = String(hookErr.message || hookErr);
          step.history.push({ status: 'cancelled', at: now, error: step.error });
          step.history = step.history.slice(-30);
          task.updatedAt = now;
          task.history.push({ status: 'running', at: now, note: 'step cancelled by control hook: ' + step.error });
          task.history = task.history.slice(-30);
          await persist();
          return fail('Step blocked by control check: ' + step.error);
        }
      }

      // Block re-running a non-retryable failed step.
      if (status === 'running' && step.status === 'failed' && !step.retryable) {
        return fail(`Step "${step.title}" is non-retryable and already failed. Create a new plan to reattempt.`);
      }

      if (!STEP_TRANSITIONS[step.status]?.has(status)) {
        return fail(`Invalid step transition: ${step.status} -> ${status}`);
      }

      const now = new Date().toISOString();
      step.status = status;
      if (progress !== undefined) step.progress = progress;
      if (outcome !== undefined) step.outcome = outcome;
      if (stepError !== undefined) step.error = stepError;
      if (summary !== undefined) step.summary = summary;
      if (status === 'running' && !step.startedAt) step.startedAt = now;
      if (STEP_TERMINAL.has(status)) step.finishedAt = now;
      step.history.push({ status, at: now, ...(outcome ? { outcome } : {}), ...(stepError ? { error: stepError } : {}) });
      step.history = step.history.slice(-30);

      // Advance task-level currentStepIndex to the next non-terminal step.
      task.currentStepIndex = task.steps.findIndex(s => !STEP_TERMINAL.has(s.status));
      if (task.currentStepIndex === -1) task.currentStepIndex = task.steps.length;

      task.updatedAt = now;
      task.history.push({ status: task.status, at: now, stepId, stepStatus: status });
      task.history = task.history.slice(-30);
      await persist();
      return output({ task, step });
    } catch (error) { return fail(error.message); }
  });

  /**
   * task_safety_stop_all — immediately cancels all pending/running steps in
   * every active task and raises the process-wide safety-stop flag.
   */
  server.registerTool('task_safety_stop_all', {
    title: 'Safety Stop All Tasks',
    description: 'Emergency: cancel all pending and running task steps across every active task and block new interactive actions until reset. Required when a Safety Violation is detected.',
    inputSchema: z.object({
      reason: z.string().min(1).max(500).default('safety_violation')
    })
  }, async ({ reason }) => {
    try {
      activateSafetyStop(reason);
      const { revoked } = revokeAllApprovals();
      if (revoked > 0) void auditLog('approval_revoked', { reason, revoked });
      const tasks = await load();
      const now = new Date().toISOString();
      let stoppedTasks = 0;
      let stoppedSteps = 0;

      for (const task of tasks) {
        if (TERMINAL.has(task.status)) continue;
        // Cancel pending/running steps.
        if (Array.isArray(task.steps)) {
          for (const step of task.steps) {
            if (!STEP_TERMINAL.has(step.status)) {
              step.status = 'cancelled';
              step.finishedAt = now;
              step.error = 'Safety stop: ' + reason;
              step.history.push({ status: 'cancelled', at: now, error: step.error });
              step.history = step.history.slice(-30);
              stoppedSteps++;
            }
          }
        }
        // Cancel the task itself.
        if (TRANSITIONS[task.status]?.has('cancelled')) {
          task.status = 'cancelled';
          task.updatedAt = now;
          task.finishedAt = now;
          task.error = 'Safety stop: ' + reason;
          task.history.push({ status: 'cancelled', at: now, note: 'safety_stop_all: ' + reason });
          task.history = task.history.slice(-30);
          stoppedTasks++;
        }
      }

      await persist();
      return output({ safetyStopActive: true, reason, stoppedTasks, stoppedSteps });
    } catch (error) { return fail(error.message); }
  });

  if (inputRequired && acceptedContent) {
    const answerSchema = z.object({ answer: z.string().min(1).max(4000) });
    server.registerTool('request_user_input', {
      title: 'Request User Input',
      description: 'Ask the connected MCP client for one user-provided text answer using the modern multi-round-trip Elicitation flow.',
      inputSchema: z.object({ message: z.string().min(1).max(1000) })
    }, async ({ message }, ctx) => {
      const accepted = acceptedContent(ctx?.mcpReq?.inputResponses, 'user_answer');
      if (accepted) {
        const parsed = answerSchema.safeParse(accepted);
        if (!parsed.success) return fail('The supplied answer did not match the requested schema.');
        return output({ status: 'answered', answer: parsed.data.answer });
      }
      return inputRequired({ inputRequests: { user_answer: inputRequired.elicit({ message, requestedSchema: answerSchema }) } });
    });
  }
}
