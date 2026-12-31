import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import { randomUUID } from 'node:crypto';

async function connectPipe(name, timeoutMs = 10000) {
  const address = '\\\\.\\pipe\\' + name;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return await new Promise((resolve, reject) => {
        const socket = net.createConnection(address);
        const timer = setTimeout(() => { socket.destroy(); reject(new Error('connect timeout')); }, 500);
        socket.once('connect', () => { clearTimeout(timer); resolve(socket); });
        socket.once('error', error => { clearTimeout(timer); reject(error); });
      });
    } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  throw new Error('helper pipe did not become available');
}

test('native helper authenticates Bridge PID and rejects non-allowlisted operations', {
  skip: !process.env.TD_PRIVILEGED_HELPER_TEST_EXE,
  timeout: 20000,
}, async () => {
  const helperPath = process.env.TD_PRIVILEGED_HELPER_TEST_EXE;
  const pipeName = 'TDPrivilegedTest-' + randomUUID();
  const identity = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
  const userSid = identity.split(',')[1]?.replaceAll('"', '').trim();
  assert.match(userSid || '', /^S-1-/);
  const child = spawn(helperPath, ['--pipe', pipeName, '--parent-pid', String(process.pid), '--user-sid', userSid], { windowsHide: true, stdio: 'ignore' });
  let socket;
  try {
    socket = await connectPipe(pipeName);
    socket.setEncoding('utf8');
    let buffer = '';
    const readResponse = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('helper response timeout')), 5000);
      const onData = chunk => {
        buffer += chunk;
        const newline = buffer.indexOf('\n');
        if (newline < 0) return;
        socket.off('data', onData);
        clearTimeout(timer);
        try { resolve(JSON.parse(buffer.slice(0, newline))); }
        catch (error) { reject(error); }
        buffer = buffer.slice(newline + 1);
      };
      socket.on('data', onData);
    });
    const requestId = randomUUID();
    socket.write(JSON.stringify({ requestId, operation: 'execute_arbitrary_command', serviceName: 'WinDefend' }) + '\n');
    const denied = await readResponse();
    assert.equal(denied.requestId, requestId);
    assert.equal(denied.ok, false);
    assert.equal(denied.error, 'operation_not_allowed');

    const allowedId = randomUUID();
    socket.write(JSON.stringify({ requestId: allowedId, operation: 'get_service_security_descriptor', serviceName: 'WinDefend' }) + '\n');
    const allowed = await readResponse();
    assert.equal(allowed.requestId, allowedId);
    assert.notEqual(allowed.error, 'operation_not_allowed');
    if (allowed.ok) assert.match(allowed.sddl, /^(?:D|O):/);
    else assert.match(allowed.error || '', /service_open_failed:5|service_security_query_failed:5/);

    socket.write(JSON.stringify({ requestId: allowedId, operation: 'get_service_security_descriptor', serviceName: 'WinDefend' }) + '\n');
    const exitCode = await new Promise(resolve => child.once('exit', resolve));
    assert.equal(exitCode, 26, 'replayed request IDs terminate the helper session');
  } finally {
    socket?.end();
    if (child.exitCode === null) child.kill();
  }
});
