import { randomUUID, createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ALLOWED_SERVICES = new Set(['WinDefend', 'MpsSvc', 'EventLog', 'Schedule', 'WdNisSvc']);
const REQUEST_TIMEOUT_MS = 15000;
const CONNECT_TIMEOUT_MS = 45000;
let sessionPromise = null;
let session = null;

function psQuote(value) { return "'" + String(value).replaceAll("'", "''") + "'"; }
async function verifyHelper(helperPath, expectedSha256) {
  if (!path.isAbsolute(helperPath) || !/^[a-f0-9]{64}$/i.test(expectedSha256 || ''))
    throw new Error('privileged_helper_integrity_configuration_missing');
  const stat = await fs.stat(helperPath);
  if (!stat.isFile()) throw new Error('privileged_helper_not_a_file');
  const actual = createHash('sha256').update(await fs.readFile(helperPath)).digest('hex');
  if (actual.toLowerCase() !== expectedSha256.toLowerCase()) throw new Error('privileged_helper_integrity_mismatch');
}
async function launchElevatedHelper(helperPath, pipeName) {
  const identity = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
  const sid = identity.split(',')[1]?.replaceAll('"', '').trim();
  if (!sid) throw new Error('privileged_helper_user_sid_unavailable');
  const script = "$ErrorActionPreference='Stop'; Start-Process -FilePath " + psQuote(helperPath) +
    " -Verb RunAs -ArgumentList @('--pipe'," + psQuote(pipeName) + ",'--parent-pid','" + process.pid + "','--user-sid'," + psQuote(sid) + ")";

  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  await new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: 'ignore' });
    const timer = setTimeout(() => { child.kill(); reject(new Error('privileged_helper_uac_timeout')); }, CONNECT_TIMEOUT_MS);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(code === 1 ? 'privileged_helper_uac_cancelled_or_launch_failed' : 'privileged_helper_launch_failed:' + code));
    });
  });
}
async function connectPipe(name) {
  const address = '\\\\.\\pipe\\' + name;
  const deadline = Date.now() + CONNECT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      return await new Promise((resolve, reject) => {
        const socket = net.createConnection(address);
        const timer = setTimeout(() => { socket.destroy(); reject(new Error('privileged_helper_connect_timeout')); }, 1200);
        socket.once('connect', () => { clearTimeout(timer); resolve(socket); });
        socket.once('error', error => { clearTimeout(timer); reject(error); });
      });
    } catch { await new Promise(resolve => setTimeout(resolve, 150)); }
  }
  throw new Error('privileged_helper_pipe_unavailable');
}
function getBackendRoot() {
  return path.resolve(process.env.TUNNEL_DASHBOARD_BACKEND_ROOT || path.dirname(fileURLToPath(import.meta.url)), '..');
}
function isInstalledBuild() {
  // Installed and portable builds ship runtime/node.exe next to the backend.
  try { return fsSync.existsSync(path.join(getBackendRoot(), 'runtime', 'node.exe')); }
  catch { return false; }
}
const EXPECTED_PRIVILEGED_HELPER_SHA256 = '22ab0aa916b4b9ba640f45ed54aef071c5afb138d2bca45101321e32a47cfa4f';
function resolveHelperConfig() {
  if (isInstalledBuild()) {
    // Installed/portable build: resolve from installer-owned resource path only.
    // Environment overrides are ignored in this mode.
    // The SHA-256 is pinned in code as a trusted anchor.
    const helperPath = path.join(getBackendRoot(), 'privileged-helper', 'PrivilegedHelper.exe');
    return { mode: 'installed', helperPath, expectedSha256: EXPECTED_PRIVILEGED_HELPER_SHA256 };
  }
  if (process.env.TD_PRIVILEGED_HELPER_DEV_MODE === '1') {
    // Development build: explicit dev mode; path and hash from env or default repo output.
    const helperPath = process.env.TD_PRIVILEGED_HELPER_PATH ||
      path.join(getBackendRoot(), 'remote-mcp-bridge', 'privileged-helper', 'publish', 'PrivilegedHelper.exe');
    const expectedSha256 = process.env.TD_PRIVILEGED_HELPER_SHA256 || '';
    return { mode: 'dev', helperPath, expectedSha256 };
  }
  throw new Error('privileged_helper_not_packaged');
}
async function startSession() {
  if (process.platform !== 'win32') throw new Error('privileged_helper_windows_only');
  const config = resolveHelperConfig();
  const helperPath = config.helperPath;
  await verifyHelper(helperPath, config.expectedSha256);
  const pipeName = 'TDPrivileged-' + randomUUID();
  await launchElevatedHelper(helperPath, pipeName);
  const socket = await connectPipe(pipeName);
  socket.setEncoding('utf8');
  let buffer = '';
  const pending = new Map();
  socket.on('data', chunk => {
    buffer += chunk;
    if (buffer.length > 32768) { socket.destroy(new Error('privileged_helper_response_overflow')); return; }
    for (;;) {
      const newline = buffer.indexOf('\n');
      if (newline < 0) break;
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      let response;
      try { response = JSON.parse(line); } catch { socket.destroy(new Error('privileged_helper_invalid_json')); return; }
      const waiter = pending.get(response.requestId);
      if (waiter) { pending.delete(response.requestId); clearTimeout(waiter.timer); waiter.resolve(response); }
    }
  });
  socket.once('close', () => {
    for (const waiter of pending.values()) { clearTimeout(waiter.timer); waiter.reject(new Error('privileged_helper_disconnected')); }
    pending.clear();
    if (session?.socket === socket) session = null;
  });
  session = {
    socket, pending,
    send(operation, serviceName) {
      if (socket.destroyed || !socket.writable) throw new Error('privileged_helper_session_closed');
      const requestId = randomUUID();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('privileged_helper_request_timeout')); }, REQUEST_TIMEOUT_MS);
        pending.set(requestId, { resolve, reject, timer });
        socket.write(JSON.stringify({ requestId, operation, serviceName }) + '\n');
      });
    },
  };
  return session;
}
async function getSession() {
  if (session?.socket && !session.socket.destroyed) return session;
  if (!sessionPromise) sessionPromise = startSession().finally(() => { sessionPromise = null; });
  return sessionPromise;
}
export async function getServiceSecurityDescriptor(serviceName) {
  if (!ALLOWED_SERVICES.has(serviceName)) throw new Error('service_not_allowed');
  const active = await getSession();
  const response = await active.send('get_service_security_descriptor', serviceName);
  if (!response.ok) throw new Error(response.error || 'privileged_helper_operation_failed');
  return { serviceName: response.serviceName, sddl: response.sddl };
}
export function resolvePrivilegedHelperConfig() { return resolveHelperConfig(); }
export function isPrivilegedHelperInstalledBuild() { return isInstalledBuild(); }
export function closePrivilegedHelperSession() {
  if (session?.socket && !session.socket.destroyed) session.socket.end();
  session = null;
}
export function resetPrivilegedHelperForTests() { closePrivilegedHelperSession(); sessionPromise = null; }