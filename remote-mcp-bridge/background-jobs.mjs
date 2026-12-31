import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'timeout']);
const VALID_JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidJobId(value) {
  return typeof value === 'string' && VALID_JOB_ID.test(value);
}

const MAX_OUTPUT_BYTES = 5 * 1024 * 1024; // 5 MB per stream
const MAX_JOBS = 200;
const JOB_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CONCURRENT = 8;

export function createPowerShellJobManager(deps) {
  const {
    dataRoot,
    projectRoot,
    safePath,
    stopSpawnedProcessTree,
    auditLog = async () => {},
    activePowerShell,
    evaluatePowerShellGuard,
    powerShellGuardError,
    instanceId = 'legacy',
  } = deps;

  const jobDir = path.join(dataRoot, 'jobs');
  const activeJobs = new Map();

  async function ensureDir() {
    await fs.mkdir(jobDir, { recursive: true });
  }

  function jobPath(jobId) {
    if (!isValidJobId(jobId)) throw new Error('Invalid job id.');
    const full = path.resolve(jobDir, jobId + '.json');
    if (!full.startsWith(path.resolve(jobDir) + path.sep)) throw new Error('Invalid job path.');
    return full;
  }
  function streamPath(jobId, stream) {
    if (!isValidJobId(jobId)) throw new Error('Invalid job id.');
    if (stream !== 'stdout' && stream !== 'stderr') throw new Error('Invalid stream.');
    const full = path.resolve(jobDir, jobId + '.' + stream + '.log');
    if (!full.startsWith(path.resolve(jobDir) + path.sep)) throw new Error('Invalid job path.');
    return full;
  }

  async function persist(job) {
    await ensureDir();
    const file = jobPath(job.jobId);
    const tmp = file + '.tmp-' + process.pid;
    const snapshot = JSON.stringify(job, null, 2);
    await fs.writeFile(tmp, snapshot, 'utf8');
    await fs.rename(tmp, file);
  }
  function persistSync(job) {
    try { fsSync.mkdirSync(jobDir, { recursive: true }); } catch { }
    const file = jobPath(job.jobId);
    const tmp = file + '.tmp-' + process.pid;
    const snapshot = JSON.stringify(job, null, 2);
    fsSync.writeFileSync(tmp, snapshot, 'utf8');
    fsSync.renameSync(tmp, file);
  }

  async function loadJob(jobId) {
    if (!isValidJobId(jobId)) return null;
    try {
      const raw = await fs.readFile(jobPath(jobId), 'utf8');
      return JSON.parse(raw);
    } catch (e) {
      if (e?.code === 'ENOENT') return null;
      throw e;
    }
  }

  async function listJobs() {
    await ensureDir();
    const names = await fs.readdir(jobDir).catch(() => []);
    const jobs = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      if (!isValidJobId(id)) continue;
      try { jobs.push(JSON.parse(await fs.readFile(path.join(jobDir, name), 'utf8'))); } catch { /* skip corrupt */ }
    }
    return jobs;
  }

  async function deleteJobFiles(jobId) {
    if (!isValidJobId(jobId)) return;
    await fs.rm(jobPath(jobId), { force: true }).catch(() => {});
    await fs.rm(streamPath(jobId, 'stdout'), { force: true }).catch(() => {});
    await fs.rm(streamPath(jobId, 'stderr'), { force: true }).catch(() => {});
  }

  async function cleanup() {
    try {
      const jobs = await listJobs();
      const now = Date.now();
      const terminal = jobs.filter(j => TERMINAL_STATUSES.has(j.status));
      for (const job of terminal) {
        const finished = job.finishedAt ? Date.parse(job.finishedAt) : Date.parse(job.updatedAt || job.createdAt);
        if (Number.isFinite(finished) && now - finished > JOB_TTL_MS) {
          await deleteJobFiles(job.jobId);
        }
      }
      // Cap total job count by removing oldest terminal jobs.
      const remaining = await listJobs();
      if (remaining.length > MAX_JOBS) {
        const removable = remaining
          .filter(j => TERMINAL_STATUSES.has(j.status))
          .sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0));
        const excess = remaining.length - MAX_JOBS;
        for (let i = 0; i < excess && i < removable.length; i++) {
          await deleteJobFiles(removable[i].jobId);
        }
      }
    } catch {
      // cleanup must never throw
    }
  }

  async function recoverOnStartup() {
    try {
      const jobs = await listJobs();
      for (const job of jobs) {
        if (job.status !== 'running' && job.status !== 'queued') continue;
        if (job.instanceId && job.instanceId !== instanceId) continue;
        if (job.pid && job.spawnedAt) {
          try { await stopSpawnedProcessTree(job.pid, job.spawnedAt); } catch { /* ignore */ }
        }
        job.status = 'failed';
        job.error = 'bridge restarted: process no longer tracked';
        job.finishedAt = new Date().toISOString();
        job.updatedAt = job.finishedAt;
        await persist(job).catch(() => {});
      }
    } catch {
      // recovery must never throw
    }
  }

  // Fire-and-forget startup tasks.
  void ensureDir().then(() => Promise.all([cleanup(), recoverOnStartup()])).catch(() => {});

  function isPidAlive(pid) {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
  }

  async function appendOutput(jobId, stream, chunk) {
    if (!chunk) return;
    let job = await loadJob(jobId);
    if (!job) return;
    const field = stream === 'stdout' ? 'stdoutSize' : 'stderrSize';
    const truncField = stream === 'stdout' ? 'stdoutTruncated' : 'stderrTruncated';
    const currentSize = Number(job[field]) || 0;
    if (currentSize >= MAX_OUTPUT_BYTES) {
      if (!job[truncField]) {
        const fresh = await loadJob(jobId);
        if (fresh) { fresh[truncField] = true; if (!fresh.finishedAt) fresh.updatedAt = new Date().toISOString(); await persist(fresh).catch(() => {}); }
      }
      return;
    }
    const remaining = MAX_OUTPUT_BYTES - currentSize;
    const toWrite = chunk.length > remaining ? chunk.slice(0, remaining) : chunk;
    const truncated = chunk.length > remaining;
    try {
      await fs.appendFile(streamPath(jobId, stream), toWrite, 'utf8');
    } catch { /* ignore */ }
    // Re-read before persisting so a terminal status set by the close handler is not clobbered.
    const fresh = await loadJob(jobId);
    if (fresh) {
      const target = fresh;
      target[field] = Math.max(Number(target[field]) || 0, currentSize + toWrite.length);
      if (truncated) target[truncField] = true;
      if (!target.finishedAt) target.updatedAt = new Date().toISOString();
      await persist(target).catch(() => {});
    }
  }

  async function start({ command, cwd = projectRoot, timeoutMs = 0 }) {
    if (typeof command !== 'string' || !command.trim()) throw new Error('command is required.');
    const working = await safePath(cwd, true);
    const guardKey = JSON.stringify([working, command]);
    const verdict = evaluatePowerShellGuard(guardKey, activePowerShell, MAX_CONCURRENT);
    if (!verdict.ok) throw powerShellGuardError(verdict);

    await ensureDir();
    const jobId = randomUUID();
    const now = new Date().toISOString();
    const job = {
      jobId,
      instanceId,
      command,
      cwd: working,
      status: 'queued',
      pid: null,
      spawnedAt: null,
      startedAt: null,
      finishedAt: null,
      exitCode: null,
      error: null,
      timeoutMs: Number(timeoutMs) || 0,
      cancelled: false,
      timedOut: false,
      stdoutSize: 0,
      stderrSize: 0,
      stdoutTruncated: false,
      stderrTruncated: false,
      createdAt: now,
      updatedAt: now,
    };
    await persist(job);

    void auditLog('job_queued', { jobId, instanceId });

    // Spawn
    let child;
    try {
      child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'RemoteSigned', '-Command', command], {
        cwd: working, windowsHide: true, env: { ...process.env }
      });
    } catch (e) {
      job.status = 'failed';
      job.error = String(e?.message || e);
      job.finishedAt = new Date().toISOString();
      job.updatedAt = job.finishedAt;
      await persist(job).catch(() => {});
      throw e;
    }

    const spawnedAt = Date.now();
    activePowerShell.set(guardKey, child.pid || 0);
    const active = { child, guardKey, cancelled: false, timedOut: false, timer: null };
    activeJobs.set(jobId, active);

    job.status = 'running';
    job.pid = child.pid || null;
    job.spawnedAt = spawnedAt;
    job.startedAt = new Date().toISOString();
    job.updatedAt = job.startedAt;
    await persist(job).catch(() => {});

    let stdoutBuf = '';
    let stderrBuf = '';
    const flushStdout = () => { if (stdoutBuf) { const c = stdoutBuf; stdoutBuf = ''; return appendOutput(jobId, 'stdout', c); } return Promise.resolve(); };
    const flushStderr = () => { if (stderrBuf) { const c = stderrBuf; stderrBuf = ''; return appendOutput(jobId, 'stderr', c); } return Promise.resolve(); };
    const flushTimer = setInterval(() => { void flushStdout(); void flushStderr(); }, 500);
    flushTimer.unref?.();

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', d => { stdoutBuf += d; if (stdoutBuf.length > 64 * 1024) flushStdout(); });
    child.stderr?.on('data', d => { stderrBuf += d; if (stderrBuf.length > 64 * 1024) flushStderr(); });

    if (job.timeoutMs > 0) {
      active.timer = setTimeout(() => {
        active.timedOut = true;
        void stopSpawnedProcessTree(child.pid, spawnedAt).catch(() => {});
      }, job.timeoutMs);
      active.timer.unref?.();
    }

    child.on('error', async e => {
      if (active.timer) clearTimeout(active.timer);
      clearInterval(flushTimer);
      await flushStdout();
      await flushStderr();
      activePowerShell.delete(guardKey);
      activeJobs.delete(jobId);
      void (async () => {
        const j = await loadJob(jobId);
        if (!j) return;
        if (j.status === 'cancelled') return;
        j.status = 'failed';
        j.error = String(e?.message || e);
        j.finishedAt = new Date().toISOString();
        j.updatedAt = j.finishedAt;
        try { persistSync(j); } catch { }
      })();
    });

    child.on('close', async code => {
      if (active.timer) clearTimeout(active.timer);
      clearInterval(flushTimer);
      await flushStdout();
      await flushStderr();
      activePowerShell.delete(guardKey);
      activeJobs.delete(jobId);
      void (async () => {
        try {
        const j = await loadJob(jobId);
        if (!j) return;
        if (j.status === 'cancelled') {
          j.exitCode = code;
          j.finishedAt = j.finishedAt || new Date().toISOString();
          j.updatedAt = j.finishedAt;
          try { persistSync(j); } catch { }
          return;
        }
        j.exitCode = code;
        j.finishedAt = new Date().toISOString();
        j.updatedAt = j.finishedAt;
        if (active.timedOut) {
          j.status = 'timeout';
          j.timedOut = true;
          j.error = j.error || ('timed out after ' + j.timeoutMs + ' ms');
        } else if (code === 0) {
          j.status = 'completed';
        } else {
          j.status = 'failed';
          j.error = j.error || ('process exited with code ' + code);
        }
        try { persistSync(j); } catch { }
        } catch { }
      })();
    });

    void auditLog('job_started', { jobId, command: String(command).slice(0, 5000), cwd: working });

    // Return immediately (do not await completion).
    return {
      jobId,
      status: 'running',
      pid: child.pid,
      cwd: working,
      timeoutMs: job.timeoutMs,
      createdAt: job.createdAt,
    };
  }

  async function status(jobId) {
    if (!isValidJobId(jobId)) throw new Error('Invalid job id.');
    const job = await loadJob(jobId);
    if (!job) throw new Error('Job not found: ' + jobId);
    if (job.instanceId && job.instanceId !== instanceId) throw new Error('Access denied: job belongs to another instance.');
    const active = activeJobs.get(jobId);
    void auditLog('job_status', { jobId, status: job.status });
    return {
      jobId: job.jobId,
      status: job.status,
      pid: job.pid,
      exitCode: job.exitCode,
      error: job.error,
      timeoutMs: job.timeoutMs,
      timedOut: job.timedOut,
      cancelled: job.cancelled,
      stdoutSize: job.stdoutSize,
      stderrSize: job.stderrSize,
      stdoutTruncated: job.stdoutTruncated,
      stderrTruncated: job.stderrTruncated,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      running: Boolean(active),
    };
  }

  async function readOutput(jobId, stream = 'both', offset, maxBytes = 100000) {
    if (!isValidJobId(jobId)) throw new Error('Invalid job id.');
    const job = await loadJob(jobId);
    if (!job) throw new Error('Job not found: ' + jobId);
    if (job.instanceId && job.instanceId !== instanceId) throw new Error('Access denied: job belongs to another instance.');
    const cap = Math.min(Math.max(1, Number(maxBytes) || 100000), 200000);

    async function readOne(s, off) {
      const file = streamPath(jobId, s);
      let size = 0;
      try { size = (await fs.stat(file)).size; } catch { size = 0; }
      const start = Math.max(0, Math.min(Number.isFinite(off) ? off : 0, size));
      const end = Math.min(size, start + cap);
      let chunk = '';
      if (end > start) {
        const fh = await fs.open(file, 'r');
        try {
          const buf = Buffer.alloc(end - start);
          await fh.read(buf, 0, buf.length, start);
          chunk = buf.toString('utf8');
        } finally {
          await fh.close();
        }
      }
      return {
        stream: s,
        offset: start,
        size,
        bytesRead: chunk.length,
        nextOffset: end,
        eof: end >= size,
        chunk,
      };
    }

    void auditLog('job_output', { jobId, stream, offset });
    if (stream === 'stdout' || stream === 'stderr') {
      const off = offset !== undefined ? offset : 0;
      return { jobId, stream, output: await readOne(stream, off) };
    }
    // both
    const stdoutOff = offset !== undefined ? offset : 0;
    // For both, use same offset? Use separate: allow offset for stdout; stderr from 0 if not provided.
    const outStdout = await readOne('stdout', stdoutOff);
    const outStderr = await readOne('stderr', 0);
    return { jobId, stream: 'both', stdout: outStdout, stderr: outStderr };
  }

  async function cancel(jobId, reason = 'user_cancelled') {
    if (!isValidJobId(jobId)) throw new Error('Invalid job id.');
    const job = await loadJob(jobId);
    if (!job) throw new Error('Job not found: ' + jobId);
    if (job.instanceId && job.instanceId !== instanceId) throw new Error('Access denied: job belongs to another instance.');
    if (TERMINAL_STATUSES.has(job.status)) {
      return {
        jobId: job.jobId,
        status: job.status,
        alreadyTerminal: true,
        message: 'Job already ' + job.status + '.',
      };
    }
    const active = activeJobs.get(jobId);
    if (active) {
      active.cancelled = true;
      if (active.timer) clearTimeout(active.timer);
      active.child?.kill?.();
      try {
        if (job.pid && job.spawnedAt) await stopSpawnedProcessTree(job.pid, job.spawnedAt);
      } catch { /* ignore */ }
    }
    job.status = 'cancelled';
    job.cancelled = true;
    job.cancelReason = String(reason || 'user_cancelled').slice(0, 500);
    job.finishedAt = new Date().toISOString();
    job.updatedAt = job.finishedAt;
    try { persistSync(job); } catch { }
    void auditLog('job_cancelled', { jobId, reason: job.cancelReason });
    return {
      jobId: job.jobId,
      status: job.status,
      pid: job.pid,
      message: 'Job cancelled.',
    };
  }

  async function shutdown() {
    for (const [jobId, active] of [...activeJobs.entries()]) {
      active.cancelled = true;
      if (active.timer) clearTimeout(active.timer);
      try { active.child?.kill?.(); } catch { }
      try {
        if (active.guardKey) activePowerShell.delete(active.guardKey);
      } catch { }
      try {
        const job = await loadJob(jobId);
        if (job && !TERMINAL_STATUSES.has(job.status)) {
          job.status = 'failed';
          job.error = job.error || 'bridge shutdown';
          job.finishedAt = new Date().toISOString();
          job.updatedAt = job.finishedAt;
          try { persistSync(job); } catch { }
        }
      } catch { }
    }
    activeJobs.clear();
  }

  return {
    start,
    status,
    readOutput,
    cancel,
    cleanup,
    shutdown,
    isValidJobId,
    jobDir,
  };
}

function textResult(value) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}
function errorResult(error) {
  return { isError: true, content: [{ type: 'text', text: String(error?.message || error) }] };
}

export function registerPowerShellJobTools(server, z, manager) {
  server.registerTool('run_powershell_start', {
    description: 'Start a PowerShell command in the background and return a Job ID immediately. Track it with run_powershell_status and run_powershell_output. Does not block the caller; suitable for long-running commands.',
    inputSchema: z.object({
      command: z.string().min(1).max(12000),
      cwd: z.string().optional(),
      timeoutMs: z.number().int().min(0).max(86400000).optional(),
    }),
    annotations: { destructiveHint: true, openWorldHint: true },
  }, async ({ command, cwd = undefined, timeoutMs = 0 }) => {
    try {
      const job = await manager.start({ command, cwd: cwd || undefined, timeoutMs });
      return textResult(job);
    } catch (e) {
      return errorResult(e);
    }
  });

  server.registerTool('run_powershell_status', {
    description: 'Get the status and progress of a background PowerShell job by Job ID.',
    inputSchema: z.object({ jobId: z.string() }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ jobId }) => {
    try {
      return textResult(await manager.status(jobId));
    } catch (e) {
      return errorResult(e);
    }
  });

  server.registerTool('run_powershell_output', {
    description: 'Read output of a background PowerShell job. Use offset for continuous reading.',
    inputSchema: z.object({
      jobId: z.string(),
      stream: z.enum(['stdout', 'stderr', 'both']).default('both'),
      offset: z.number().int().min(0).optional(),
      maxBytes: z.number().int().min(1).max(200000).optional(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ jobId, stream = 'both', offset, maxBytes }) => {
    try {
      return textResult(await manager.readOutput(jobId, stream, offset, maxBytes));
    } catch (e) {
      return errorResult(e);
    }
  });

  server.registerTool('run_powershell_cancel', {
    description: 'Cancel a running background PowerShell job and terminate its process tree.',
    inputSchema: z.object({
      jobId: z.string(),
      reason: z.string().max(500).optional(),
    }),
    annotations: { destructiveHint: true, openWorldHint: true },
  }, async ({ jobId, reason }) => {
    try {
      return textResult(await manager.cancel(jobId, reason));
    } catch (e) {
      return errorResult(e);
    }
  });
}
