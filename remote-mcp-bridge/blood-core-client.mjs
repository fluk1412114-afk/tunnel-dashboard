import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export const BLOOD_CORE_PROTOCOL_VERSION = 1;
export const BLOOD_CORE_MAX_REQUEST_BYTES = 4096;
export const BLOOD_CORE_MAX_RESPONSE_BYTES = 4096;
const OPERATIONS = new Set(['hello', 'health', 'transition', 'shutdown']);

function validateCounter(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`Blood Core ${name} must be a non-negative safe integer`);
}

export function createBloodCoreClient({ executable, timeoutMs = 1500, maxResponseBytes = BLOOD_CORE_MAX_RESPONSE_BYTES } = {}) {
  if (typeof executable !== 'string' || !executable.trim()) throw new TypeError('Blood Core executable is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 10000) throw new RangeError('Invalid Blood Core timeout');
  if (!Number.isInteger(maxResponseBytes) || maxResponseBytes < 64 || maxResponseBytes > BLOOD_CORE_MAX_RESPONSE_BYTES) throw new RangeError('Invalid Blood Core response limit');

  async function request(operation, fields = {}) {
    if (!OPERATIONS.has(operation)) throw new Error('Unsupported Blood Core operation');
    const state = fields.state ?? '';
    const event = fields.event ?? '';
    const nowMs = fields.nowMs ?? 0;
    const deadlineMs = fields.deadlineMs ?? 0;
    if (typeof state !== 'string' || Buffer.byteLength(state, 'utf8') > 128) throw new TypeError('Blood Core state must be a string no longer than 128 bytes');
    if (typeof event !== 'string' || Buffer.byteLength(event, 'utf8') > 128) throw new TypeError('Blood Core event must be a string no longer than 128 bytes');
    validateCounter(nowMs, 'nowMs');
    validateCounter(deadlineMs, 'deadlineMs');

    const requestId = randomUUID();
    const payload = JSON.stringify({ version: BLOOD_CORE_PROTOCOL_VERSION, request_id: requestId, operation, state, event, now_ms: nowMs, deadline_ms: deadlineMs });
    if (Buffer.byteLength(payload, 'utf8') > BLOOD_CORE_MAX_REQUEST_BYTES) throw new RangeError('Blood Core request exceeds protocol limit');

    return await new Promise((resolve, reject) => {
      const child = spawn(executable, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], shell: false });
      let stdout = Buffer.alloc(0);
      let stderr = '';
      let settled = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error); else resolve(value);
      };
      const timer = setTimeout(() => { child.kill(); finish(new Error('Blood Core request timeout')); }, timeoutMs);
      timer.unref?.();
      child.stdout.on('data', chunk => {
        if (stdout.length + chunk.length > maxResponseBytes) {
          child.kill();
          finish(new Error('Blood Core response exceeds protocol limit'));
          return;
        }
        stdout = Buffer.concat([stdout, chunk]);
      });
      child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString('utf8')).slice(-2048); });
      child.once('error', error => finish(error));
      child.stdin.once('error', error => finish(error));
      child.once('close', code => {
        if (settled) return;
        if (code !== 0) return finish(new Error(`Blood Core exited ${code}: ${stderr}`));
        let response;
        try { response = JSON.parse(stdout.toString('utf8')); } catch { return finish(new Error('Blood Core returned malformed JSON')); }
        if (!response || typeof response !== 'object' || Array.isArray(response) ||
            response.version !== BLOOD_CORE_PROTOCOL_VERSION || response.request_id !== requestId) {
          return finish(new Error('Blood Core response identity/version mismatch'));
        }
        if (typeof response.status !== 'string' || typeof response.result !== 'string' || typeof response.error_code !== 'string') {
          return finish(new Error('Blood Core response schema mismatch'));
        }
        if (response.status !== 'ok') return finish(Object.assign(new Error(`Blood Core error: ${response.error_code || 'unknown'}`), { code: response.error_code }));
        if (response.error_code !== '') return finish(new Error('Blood Core success response contains an error code'));
        finish(null, response);
      });
      child.stdin.end(payload);
    });
  }

  return Object.freeze({
    hello: () => request('hello'),
    health: () => request('health'),
    transition: ({ state, event, nowMs = 0, deadlineMs = 0 }) => request('transition', { state, event, nowMs, deadlineMs }),
    cancel: ({ state, nowMs = 0 }) => request('transition', { state, event: 'cancel', nowMs }),
    shutdown: () => request('shutdown'),
  });
}
