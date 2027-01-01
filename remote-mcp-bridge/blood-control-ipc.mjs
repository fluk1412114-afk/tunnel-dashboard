import net from 'node:net';
import { spawn, execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { realpath } from 'node:fs/promises';

const MAGIC = 0x31435442;
const VERSION = 2;
const PORT = 47632;
const MAX_TEXT_BYTES = 4096;
const OPCODE = Object.freeze({ ping: 0, mouseMove: 1, mouseButton: 2, key: 3, typeUtf8: 4, scroll: 5 });
// bit0: the client claims the input came from a trusted Blood worker. This is a claim only.
const TRUST_CLAIM = 1;
const START_TIME_TOLERANCE_MS = 2000;
const PROVE_TIMEOUT_MS = 5000;

/** Failure mode: Blood refuses the action instead of silently using another input path. */
export const BLOOD_FAILURE_POLICY = 'fail_closed';

/**
 * Pure ownership decision. It trusts no client boolean by itself: the caller must pass a worker
 * that the bridge already verified. userOwnsDesktop always wins.
 */
export function decideOwnership({ owner, workerTrusted, workerAlive, userOwnsDesktop, bloodWasTrustedBefore }) {
  if (userOwnsDesktop) return { owner: 'USER', reason: 'user_owns_desktop' };
  if (!workerAlive) return { owner: 'NONE', reason: 'worker_not_running' };
  if (workerTrusted && owner === 'AI') return { owner: 'AI', reason: 'blood_control' };
  if (owner === 'AI' && !workerTrusted && bloodWasTrustedBefore) return { owner: 'USER', reason: 'blood_untrusted_input' };
  return { owner, reason: owner === 'AI' ? 'session_active' : 'no_owner' };
}

/**
 * Verify the worker the bridge started, by PID, process creation time and executable path.
 * A PID alone is not proof: Windows can reuse it after exit. Fail closed on any doubt.
 */
export async function verifyWorkerProvenance({ pid, executablePath, startedAtMs, spawnPid, spawnStartedAtMs, spawnExecutablePath }) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return { ok: false, reason: 'invalid-pid' };
  if (!Number.isSafeInteger(startedAtMs) || startedAtMs <= 0) return { ok: false, reason: 'invalid-start-time' };
  if (spawnPid !== undefined && pid !== spawnPid) return { ok: false, reason: 'pid-mismatch' };
  if (spawnStartedAtMs !== undefined && Math.abs(spawnStartedAtMs - startedAtMs) > START_TIME_TOLERANCE_MS) return { ok: false, reason: 'start-time-mismatch' };
  if (spawnExecutablePath !== undefined && executablePath && spawnExecutablePath && executablePath.toLowerCase() !== spawnExecutablePath.toLowerCase()) return { ok: false, reason: 'executable-mismatch' };
  if (!executablePath || !executablePath.trim()) return { ok: false, reason: 'missing-executable-path' };
  const expectedStart = spawnStartedAtMs !== undefined ? spawnStartedAtMs : startedAtMs;
  try {
    const result = await execFileAsync('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      '$p=Get-CimInstance Win32_Process -Filter ("ProcessId=" + $env:TD_PID) -ErrorAction SilentlyContinue; if(-not $p){"none"} else { "$($p.ProcessId)|$($p.CreationDate)|$($p.ExecutablePath)" }',
    ], { env: { ...process.env, TD_PID: String(pid) }, windowsHide: true, timeout: PROVE_TIMEOUT_MS });
    const line = String(result.stdout || '').trim();
    if (!line || line === 'none') return { ok: false, reason: 'process-not-running' };
    const parts = line.split('|');
    const rawPid = parts[0];
    const rawCreated = parts[1] || '';
    const rawPath = parts.slice(2).join('|');
    if (!Number.isSafeInteger(Number(rawPid)) || Number(rawPid) !== pid) return { ok: false, reason: 'pid-reused' };
    if (!rawPath) return { ok: false, reason: 'no-executable-path' };
    if (executablePath.toLowerCase() !== rawPath.toLowerCase()) return { ok: false, reason: 'executable-path-mismatch' };
    const actual = Date.parse(rawCreated);
    if (!Number.isFinite(actual) || Math.abs(actual - expectedStart) > START_TIME_TOLERANCE_MS) return { ok: false, reason: 'start-time-mismatch' };
    return { ok: true, pid, executablePath: rawPath };
  } catch {
    return { ok: false, reason: 'provenance-check-failed' };
  }
}

function execFileAsync(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (error, stdout) => (error ? reject(error) : resolve({ stdout })));
  });
}

function requestBuffer(opcode, arg0 = 0, arg1 = 0, payload = Buffer.alloc(0), flags = 0) {
  if (!Buffer.isBuffer(payload) || payload.length > MAX_TEXT_BYTES) throw new RangeError('Invalid Blood control payload length');
  if (!Number.isInteger(flags) || flags < 0 || flags > 0xffffffff) throw new RangeError('Invalid request flags');
  const header = Buffer.alloc(28);
  header.writeUInt32LE(MAGIC, 0);
  header.writeUInt32LE(VERSION, 4);
  header.writeUInt32LE(opcode, 8);
  header.writeInt32LE(arg0, 12);
  header.writeInt32LE(arg1, 16);
  header.writeUInt32LE(payload.length, 20);
  header.writeUInt32LE(flags, 24);
  return Buffer.concat([header, payload]);
}

export function sendBloodControlRequest({ host = '127.0.0.1', port = PORT, opcode, arg0 = 0, arg1 = 0, payload, flags = 0, timeoutMs = 5000 }) {
  const bytes = requestBuffer(opcode, arg0, arg1, payload, flags);
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let response = Buffer.alloc(0);
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error); else resolve(value);
    };
    socket.setTimeout(timeoutMs, () => finish(new Error('Blood control IPC timeout')));
    socket.on('error', error => finish(error));
    socket.on('data', chunk => {
      response = Buffer.concat([response, chunk]);
      if (response.length < 12) return;
      if (response.readUInt32LE(0) !== MAGIC) return finish(new Error('Invalid Blood control response magic'));
      const status = response.readInt32LE(4);
      const responseFlags = response.readUInt32LE(8);
      finish(status === 0 ? null : Object.assign(new Error(`Blood control operation failed with Windows error ${status}`), { code: status }), { status, flags: responseFlags });
    });
    socket.once('connect', () => socket.write(bytes));
  });
}

/**
 * Start the worker, verify its provenance once, and re-verify before every input call.
 * If the worker dies or provenance stops matching, it is killed and the call fails closed.
 * No fallback to another input path happens here by design.
 */
export async function startBloodControlWorker({ executable, host = '127.0.0.1', port = PORT, startupTimeoutMs = 8000, onExit = () => {} } = {}) {
  if (!executable) throw new TypeError('executable is required');
  if (host !== '127.0.0.1' || !Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Blood control worker must use a valid loopback port');
  const canonical = await realpath(executable).catch(() => null);
  if (!canonical) throw new Error(`Blood control worker executable not found: ${executable}`);
  const child = spawn(canonical, [], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, TD_BLOOD_CONTROL_PORT: String(port) } });
  const spawnedAt = Date.now();
  let exited = null;
  let terminated = null;
  const killWorker = async reason => {
    if (terminated) return terminated;
    terminated = Promise.resolve();
    exited = { code: null, signal: 'terminate', reason };
    try { child.kill(); } catch { }
    onExit(exited);
    return terminated;
  };
  child.once('exit', (code, signal) => {
    exited = { code, signal };
    onExit(exited);
  });
  let stderr = '';
  child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-8192); });
  const deadline = Date.now() + startupTimeoutMs;
  let ready = false;
  while (Date.now() < deadline && !exited) {
    try {
      const result = await sendBloodControlRequest({ host, port, opcode: OPCODE.ping, payload: Buffer.alloc(0), timeoutMs: 350 });
      if (result && result.flags !== 0) throw new Error('Blood worker replied with unexpected flags');
      ready = true;
      break;
    } catch { await delay(100); }
  }
  if (!ready) {
    await killWorker('not-ready');
    throw new Error(`Blood control worker failed to become ready${exited ? ` (exit ${exited.code})` : ''}: ${stderr}`);
  }
  const workerRecord = { pid: child.pid, executablePath: canonical, startedAtMs: spawnedAt };
  const probe = await verifyWorkerProvenance({ ...workerRecord, spawnPid: child.pid, spawnStartedAtMs: spawnedAt, spawnExecutablePath: canonical });
  if (!probe.ok) {
    await killWorker('initial-provenance-failed');
    throw new Error(`Blood control worker provenance check failed: ${probe.reason}`);
  }
  // Re-check before every call so a replaced or exited process is never used.
  const ensureAlive = async () => {
    if (exited) throw new Error('Blood control worker is not running');
    const check = await verifyWorkerProvenance({ ...workerRecord, spawnPid: child.pid, spawnStartedAtMs: spawnedAt, spawnExecutablePath: canonical });
    if (!check.ok) {
      await killWorker('provenance-during-call');
      throw new Error(`Blood control worker provenance check failed: ${check.reason}`);
    }
    return check;
  };
  const call = async (opcode, arg0 = 0, arg1 = 0, payload, flags = 0) => {
    await ensureAlive();
    if (exited) throw new Error('Blood control worker is not running');
    return sendBloodControlRequest({ host, port, opcode, arg0, arg1, payload, flags });
  };
  return {
    pid: child.pid,
    executablePath: canonical,
    startedAtMs: spawnedAt,
    provenance: probe,
    failurePolicy: BLOOD_FAILURE_POLICY,
    mouseMove: (x, y) => {
      if (!Number.isInteger(x) || !Number.isInteger(y)) throw new TypeError('mouse coordinates must be integers');
      return call(OPCODE.mouseMove, x, y, undefined, TRUST_CLAIM);
    },
    scroll: (x, y, delta) => {
      if (!Number.isInteger(x) || !Number.isInteger(y)) throw new TypeError('mouse coordinates must be integers');
      if (!Number.isInteger(delta) || delta < -20 || delta > 20 || delta === 0) throw new RangeError('scroll delta must be a non-zero integer from -20 to 20');
      return call(OPCODE.scroll, x, y, undefined, TRUST_CLAIM + ((delta & 0xffff) * 0x10000));
    },    mouseButton: (button, down) => {
      if (![1, 2, 3].includes(button) || typeof down !== 'boolean') throw new TypeError('button must be 1 (left), 2 (right), or 3 (middle); down must be boolean');
      return call(OPCODE.mouseButton, button, down ? 1 : 0, undefined, TRUST_CLAIM);
    },
    key: (virtualKey, down) => {
      if (!Number.isInteger(virtualKey) || virtualKey < 1 || virtualKey > 0xfe || typeof down !== 'boolean') throw new TypeError('virtualKey must be 1..254 and down must be boolean');
      return call(OPCODE.key, virtualKey, down ? 1 : 0, undefined, TRUST_CLAIM);
    },
    typeText: text => {
      if (typeof text !== 'string') throw new TypeError('text must be a string');
      const payload = Buffer.from(text, 'utf8');
      if (!payload.length || payload.length > MAX_TEXT_BYTES) throw new RangeError(`text must encode to 1..${MAX_TEXT_BYTES} UTF-8 bytes`);
      return call(OPCODE.typeUtf8, 0, 0, payload, TRUST_CLAIM);
    },
    ping: () => sendBloodControlRequest({ host, port, opcode: OPCODE.ping, timeoutMs: 350 }),
    close: async () => { if (!exited) await killWorker('closed'); },
    get status() { return exited ? 'exited' : 'running'; },
    get stderr() { return stderr; }
  };
}

export const bloodControlProtocol = Object.freeze({ magic: MAGIC, version: VERSION, port: PORT, maxTextBytes: MAX_TEXT_BYTES, opcodes: OPCODE, trustClaim: TRUST_CLAIM, failurePolicy: BLOOD_FAILURE_POLICY });
