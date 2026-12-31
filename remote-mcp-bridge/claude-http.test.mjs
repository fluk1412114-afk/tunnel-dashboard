import assert from 'node:assert/strict';
import { createServer as createNetServer } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startClaudeHttpGateway } from './claude-http.mjs';
import { startScreenStream } from './screen-stream.mjs';
import { registerHarness, revokeAllEvidence, consumeHarnessEvidence } from './safety-gate.mjs';
import * as z from 'zod/v4';

async function freePort() {
  const server = createNetServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'td-vision-gateway-'));
const gatewayPort = await freePort();
const streamPort = await freePort();
const previous = {
  gatewayPort: process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP_PORT,
  streamPort: process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_PORT,
  streamHost: process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_HOST,
  gatewayDisabled: process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP,
  gatewayToken: process.env.TUNNEL_DASHBOARD_CLAUDE_TOKEN,
  trustedHarness: process.env.TUNNEL_DASHBOARD_TRUSTED_HARNESS
};
let screen;
let shutdown;
let captures = 0;
try {
  process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP_PORT = String(gatewayPort);
  process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_PORT = String(streamPort);
  process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_HOST = '127.0.0.1';
  delete process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP;
  delete process.env.TUNNEL_DASHBOARD_CLAUDE_TOKEN;
  process.env.TUNNEL_DASHBOARD_TRUSTED_HARNESS = '1';
  revokeAllEvidence();
  registerHarness('http-test-harness', 'http-test-credential');
  process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE = '0';

  screen = await startScreenStream({
    dataRoot,
    captureJpeg: async () => Buffer.from('jpeg-frame-' + (++captures)),
    isBusy: () => false
  });
  screen.start({ fps: 6, quality: 45, maxWidth: 640 });
  const approvalProbe = async ({ __harnessApprovalId, value }, extra) => {
    const verdict = consumeHarnessEvidence(__harnessApprovalId, { sessionId: extra?.sessionId ?? null, action: 'approval_probe', params: { value }, riskLevel: 'HIGH' });
    return { content: [{ type: 'text', text: JSON.stringify(verdict) }] };
  };
  const toolDefinitions = [['approval_probe', { description: 'Test transport session binding.', inputSchema: z.object({ __harnessApprovalId: z.string(), value: z.string() }) }, approvalProbe]];
  shutdown = await startClaudeHttpGateway({ toolDefinitions, dataRoot, getScreenStream: () => screen });
  const token = (await fs.readFile(path.join(dataRoot, 'claude-connector-token.txt'), 'utf8')).trim();
  const base = 'http://127.0.0.1:' + gatewayPort;
  const headers = { authorization: 'Bearer ' + token };

  const initialized = await fetch(base + '/mcp', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'td-approval-test', version: '1.0.0' } } })
  });
  assert.equal(initialized.status, 200, 'MCP initialize should create a live HTTP session');
  const mcpSessionId = initialized.headers.get('mcp-session-id');
  assert.ok(mcpSessionId, 'Bridge should issue an MCP session id');
  await fetch(base + '/mcp', { method: 'POST', headers: { ...headers, 'mcp-session-id': mcpSessionId, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });

  const approvalBody = { harnessId: 'http-test-harness', credential: 'http-test-credential', action: 'approval_probe', params: { value: 'session-bound' }, target: null, context: null, riskLevel: 'HIGH', sessionId: 'caller-forged-session' };
  const bodyOnlySession = await fetch(base + '/approval/issue', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(approvalBody) });
  assert.equal(bodyOnlySession.status, 409, 'a body-supplied session id must not authorize evidence issuance');
  const unknownSession = await fetch(base + '/approval/issue', { method: 'POST', headers: { ...headers, 'mcp-session-id': 'unknown-session', 'content-type': 'application/json' }, body: JSON.stringify(approvalBody) });
  assert.equal(unknownSession.status, 409, 'unknown MCP sessions must not authorize evidence issuance');
  const invalidCredential = await fetch(base + '/approval/issue', { method: 'POST', headers: { ...headers, 'mcp-session-id': mcpSessionId, 'content-type': 'application/json' }, body: JSON.stringify({ ...approvalBody, credential: 'wrong-credential' }) });
  assert.equal(invalidCredential.status, 403, 'invalid Harness credentials must be rejected without crashing the route');
  const issuedResponse = await fetch(base + '/approval/issue', { method: 'POST', headers: { ...headers, 'mcp-session-id': mcpSessionId, 'content-type': 'application/json' }, body: JSON.stringify(approvalBody) });
  assert.equal(issuedResponse.status, 200, 'an active Bridge-issued MCP session should authorize evidence issuance');
  const issuedEvidence = await issuedResponse.json();
  assert.equal(issuedEvidence.sessionId, mcpSessionId, 'evidence must bind to the Bridge-issued MCP session');
  const probeCall = await fetch(base + '/mcp', { method: 'POST', headers: { ...headers, 'mcp-session-id': mcpSessionId, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'approval_probe', arguments: { __harnessApprovalId: issuedEvidence.evidenceId, value: 'session-bound' } } }) });
  assert.equal(probeCall.status, 200, 'MCP tool call should use the initialized session');
  const probeResponse = await probeCall.json();
  const probeVerdict = JSON.parse(probeResponse.result.content[0].text);
  assert.equal(probeVerdict.ok, true, 'tool handler must receive the same Bridge-issued MCP session context');
  revokeAllEvidence();
  revokeAllEvidence();

  const denied = await fetch(base + '/vision/status');
  assert.equal(denied.status, 401, 'Remote Vision must require gateway bearer authentication');

  const status = await fetch(base + '/vision/status', { headers });
  assert.equal(status.status, 200);
  const statusBody = await status.json();
  assert.equal(statusBody.active, true);
  assert.equal(statusBody.transport, 'authenticated-http-mjpeg');

  const stream = await fetch(base + '/vision/stream', { headers });
  assert.equal(stream.status, 200);
  assert.ok(stream.headers.get('content-type').includes('multipart/x-mixed-replace'));
  const reader = stream.body.getReader();
  let streamBytes = '';
  for (let i = 0; i < 4 && !streamBytes.includes('jpeg-frame-'); i++) {
    const part = await reader.read();
    if (part.done) break;
    streamBytes += Buffer.from(part.value).toString('utf8');
  }
  await reader.cancel();
  assert.match(streamBytes, /jpeg-frame-/, 'remote MJPEG relay must carry live frames from the local capture server');

  const latest = await fetch(base + '/vision/latest', { headers });
  assert.equal(latest.status, 200);
  assert.ok(latest.headers.get('content-type').includes('image/jpeg')); 
  assert.match(await latest.text(), /jpeg-frame-/);

  screen.stop();
  const paused = await fetch(base + '/vision/stream', { headers });
  assert.equal(paused.status, 409, 'remote feed must stop when the desktop stream is taken over');
  screen.start({ fps: 6, quality: 45, maxWidth: 640 });
  const resumed = await fetch(base + '/vision/latest', { headers });
  assert.equal(resumed.status, 200, 'remote feed must resume when the stream is returned');

  console.log(JSON.stringify({ pass: true, checks: 17, captures, gatewayPort, streamPort }));
} finally {
  if (shutdown) await shutdown();
  if (screen) await screen.shutdown();
  await fs.rm(dataRoot, { recursive: true, force: true });
  for (const [key, value] of Object.entries({
    TUNNEL_DASHBOARD_CLAUDE_HTTP_PORT: previous.gatewayPort,
    TUNNEL_DASHBOARD_SCREEN_STREAM_PORT: previous.streamPort,
    TUNNEL_DASHBOARD_SCREEN_STREAM_HOST: previous.streamHost,
    TUNNEL_DASHBOARD_CLAUDE_HTTP: previous.gatewayDisabled,
    TUNNEL_DASHBOARD_CLAUDE_TOKEN: previous.gatewayToken,
    TUNNEL_DASHBOARD_TRUSTED_HARNESS: previous.trustedHarness
  })) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}
