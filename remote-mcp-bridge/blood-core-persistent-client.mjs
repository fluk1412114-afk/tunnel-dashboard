import { spawn } from 'node:child_process';

export const BLOOD_CORE_PERSISTENT_PROTOCOL_VERSION = 1;
const DEFAULT_MAX_FRAME_BYTES = 4096;

function abortError(message = 'Blood Core request cancelled') {
  return Object.assign(new Error(message), { name: 'AbortError', code: 'ABORT_ERR' });
}

export function createBloodCorePersistentClient({
  executable,
  args = [],
  maxQueueLength = 256,
  maxFrameBytes = DEFAULT_MAX_FRAME_BYTES,
  requestTimeoutMs = 5000,
  restartBackoffMs = 50,
} = {}) {
  if (typeof executable !== 'string' || executable.length === 0) throw new TypeError('executable is required');
  if (!Array.isArray(args) || args.some(value => typeof value !== 'string')) throw new TypeError('args must be strings');
  if (!Number.isSafeInteger(maxQueueLength) || maxQueueLength < 1 || maxQueueLength > 4096) throw new RangeError('maxQueueLength must be 1..4096');
  if (!Number.isSafeInteger(maxFrameBytes) || maxFrameBytes < 128 || maxFrameBytes > DEFAULT_MAX_FRAME_BYTES) throw new RangeError('maxFrameBytes must be 128..4096');
  if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs < 10 || requestTimeoutMs > 120000) throw new RangeError('requestTimeoutMs must be 10..120000');
  if (!Number.isSafeInteger(restartBackoffMs) || restartBackoffMs < 0 || restartBackoffMs > 30000) throw new RangeError('restartBackoffMs must be 0..30000');

  let child = null;
  let stdout = Buffer.alloc(0);
  let stderr = '';
  let sequence = 0;
  let inFlight = null;
  let queue = [];
  let closed = false;
  let shuttingDown = false;
  let restartAfter = 0;
  let restartCount = 0;
  let pumpScheduled = false;

  const failItem = (item, error) => {
    if (!item || item.settled) return;
    item.settled = true;
    clearTimeout(item.timer);
    item.reject(error);
  };

  const resolveItem = (item, response) => {
    if (!item || item.settled) return;
    item.settled = true;
    clearTimeout(item.timer);
    item.resolve(response);
  };

  const failWorker = (error, { preserveQueue = false } = {}) => {
    const current = child;
    child = null;
    stdout = Buffer.alloc(0);
    if (inFlight) {
      failItem(inFlight, error);
      inFlight = null;
    }
    if (!preserveQueue) {
      for (const item of queue.splice(0)) failItem(item, error);
    }
    if (current && current.exitCode === null && !current.killed) current.kill();
    if (!closed && !shuttingDown) {
      restartCount += 1;
      restartAfter = Date.now() + Math.min(2000, restartBackoffMs * (2 ** Math.min(restartCount - 1, 5)));
    }
  };

  const parseLine = line => {
    if (line.length === 0 || line.length > maxFrameBytes) throw new Error('Blood Core response frame length invalid');
    let response;
    try { response = JSON.parse(line.toString('utf8')); }
    catch { throw new Error('Blood Core returned malformed JSON'); }
    if (!response || typeof response !== 'object' || Array.isArray(response) ||
        response.version !== BLOOD_CORE_PERSISTENT_PROTOCOL_VERSION ||
        typeof response.request_id !== 'string' ||
        typeof response.status !== 'string' ||
        typeof response.result !== 'string' ||
        typeof response.error_code !== 'string') {
      throw new Error('Blood Core response schema/version mismatch');
    }
    if (!inFlight || response.request_id !== inFlight.id) throw new Error('Blood Core response request identity mismatch');
    const item = inFlight;
    inFlight = null;
    if (response.status !== 'ok') {
      failItem(item, Object.assign(new Error(`Blood Core error: ${response.error_code || 'unknown'}`), { code: response.error_code }));
    } else if (response.error_code !== '') {
      failItem(item, new Error('Blood Core success response contains an error code'));
    } else {
      resolveItem(item, response);
    }
    if (item.operation === 'shutdown') {
      shuttingDown = true;
      if (child?.stdin && !child.stdin.destroyed) child.stdin.end();
    }
    schedulePump();
  };

  const startWorker = () => {
    if (child || closed || shuttingDown) return;
    if (Date.now() < restartAfter) {
      if (!pumpScheduled) {
        pumpScheduled = true;
        setTimeout(() => { pumpScheduled = false; schedulePump(); }, restartAfter - Date.now()).unref?.();
      }
      return;
    }
    const proc = spawn(executable, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    child = proc;
    stdout = Buffer.alloc(0);
    stderr = '';
    proc.stdout.on('data', chunk => {
      if (child !== proc) return;
      stdout = Buffer.concat([stdout, chunk]);
      if (stdout.length > maxFrameBytes + 1 && stdout.indexOf(10) < 0) {
        failWorker(new Error('Blood Core response exceeds frame limit'));
        return;
      }
      let newline;
      while ((newline = stdout.indexOf(10)) >= 0) {
        const line = stdout.subarray(0, newline);
        stdout = stdout.subarray(newline + 1);
        try { parseLine(line); }
        catch (error) { failWorker(error); return; }
      }
      if (stdout.length > maxFrameBytes) failWorker(new Error('Blood Core response exceeds frame limit'));
    });
    proc.stderr.on('data', chunk => { stderr = (stderr + chunk.toString('utf8')).slice(-2048); });
    proc.once('error', error => {
      if (child === proc) failWorker(new Error(`Blood Core spawn/worker error: ${error.message}`), { preserveQueue: true });
      schedulePump();
    });
    proc.once('close', code => {
      if (child !== proc) return;
      const wasShutdown = shuttingDown;
      child = null;
      if (wasShutdown) {
        if (stdout.length !== 0) failWorker(new Error('Blood Core emitted a truncated response during shutdown'));
        return;
      }
      const error = new Error(`Blood Core worker exited ${code}: ${stderr}`);
      if (inFlight) { failItem(inFlight, error); inFlight = null; }
      if (queue.length) {
        restartCount += 1;
        restartAfter = Date.now() + Math.min(2000, restartBackoffMs * (2 ** Math.min(restartCount - 1, 5)));
      }
      schedulePump();
    });
  };

  const schedulePump = () => {
    if (closed || shuttingDown || inFlight || queue.length === 0) return;
    queueMicrotask(pump);
  };

  const pump = () => {
    if (closed || shuttingDown || inFlight || queue.length === 0) return;
    startWorker();
    if (!child || child.stdin.destroyed) return;
    const item = queue.shift();
    inFlight = item;
    const payload = Buffer.from(`${JSON.stringify(item.request)}\n`, 'utf8');
    if (payload.length - 1 > maxFrameBytes) {
      inFlight = null;
      failItem(item, new Error('Blood Core request exceeds frame limit'));
      schedulePump();
      return;
    }
    try {
      child.stdin.write(payload, error => {
        if (error && inFlight === item) failWorker(new Error(`Blood Core stdin failed: ${error.message}`));
      });
    } catch (error) {
      failWorker(new Error(`Blood Core stdin failed: ${error.message}`));
    }
  };

  const request = (operation, fields = {}, options = {}) => {
    if (closed || shuttingDown) return Promise.reject(new Error('Blood Core client is closed'));
    if (typeof operation !== 'string' || !['hello', 'health', 'transition', 'shutdown'].includes(operation)) return Promise.reject(new TypeError('unsupported Blood Core operation'));
    if (queue.length + (inFlight ? 1 : 0) >= maxQueueLength) return Promise.reject(Object.assign(new Error('Blood Core queue is full'), { code: 'QUEUE_FULL' }));
    const id = `bc-${++sequence}`;
    const requestBody = {
      version: BLOOD_CORE_PERSISTENT_PROTOCOL_VERSION,
      request_id: id,
      operation,
      state: fields.state ?? '',
      event: fields.event ?? '',
      now_ms: fields.nowMs ?? 0,
      deadline_ms: fields.deadlineMs ?? 0,
    };
    if (typeof requestBody.state !== 'string' || Buffer.byteLength(requestBody.state) > 128) return Promise.reject(new TypeError('state must be a string up to 128 UTF-8 bytes'));
    if (typeof requestBody.event !== 'string' || Buffer.byteLength(requestBody.event) > 128) return Promise.reject(new TypeError('event must be a string up to 128 UTF-8 bytes'));
    if (!Number.isSafeInteger(requestBody.now_ms) || requestBody.now_ms < 0 || !Number.isSafeInteger(requestBody.deadline_ms) || requestBody.deadline_ms < 0) return Promise.reject(new RangeError('timestamps must be non-negative safe integers'));
    const payloadLength = Buffer.byteLength(JSON.stringify(requestBody));
    if (payloadLength > maxFrameBytes) return Promise.reject(new Error('Blood Core request exceeds frame limit'));
    const promise = new Promise((resolve, reject) => {
      const item = { id, operation, request: requestBody, resolve, reject, settled: false, timer: null };
      const timeout = options.timeoutMs ?? requestTimeoutMs;
      if (!Number.isSafeInteger(timeout) || timeout < 10 || timeout > 120000) return reject(new RangeError('timeoutMs must be 10..120000'));
      item.timer = setTimeout(() => {
        if (inFlight === item) {
          failWorker(new Error('Blood Core request timeout'));
        } else {
          const index = queue.indexOf(item);
          if (index >= 0) queue.splice(index, 1);
          failItem(item, new Error('Blood Core request timeout while queued'));
          schedulePump();
        }
      }, timeout);
      item.timer.unref?.();
      queue.push(item);
      schedulePump();
    });
    Object.defineProperty(promise, 'requestId', { value: id });
    return promise;
  };

  const cancel = requestId => {
    const index = queue.findIndex(item => item.id === requestId);
    if (index >= 0) {
      const [item] = queue.splice(index, 1);
      failItem(item, abortError());
      return true;
    }
    if (inFlight?.id === requestId) {
      failWorker(abortError('Blood Core in-flight request cancelled'));
      schedulePump();
      return true;
    }
    return false;
  };

  const close = async () => {
    if (closed) return;
    if (shuttingDown) return;
    try {
      await request('shutdown');
    } finally {
      closed = true;
      for (const item of queue.splice(0)) failItem(item, new Error('Blood Core client closed'));
      if (child && child.exitCode === null) child.kill();
      child = null;
    }
  };

  return Object.freeze({
    request,
    hello: () => request('hello'),
    health: () => request('health'),
    transition: ({ state, event, nowMs = 0, deadlineMs = 0 } = {}) => request('transition', { state, event, nowMs, deadlineMs }),
    cancel,
    close,
    getStats: () => Object.freeze({ queued: queue.length, inFlight: inFlight ? 1 : 0, workerPid: child?.pid ?? null, restartCount }),
  });
}
