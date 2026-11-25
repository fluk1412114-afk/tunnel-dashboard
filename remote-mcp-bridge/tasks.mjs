import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const MAX_TASKS = 200;
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
const TRANSITIONS = {
  queued: new Set(['running', 'cancelled']),
  running: new Set(['completed', 'failed', 'cancelled']),
  completed: new Set(),
  failed: new Set(),
  cancelled: new Set()
};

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
