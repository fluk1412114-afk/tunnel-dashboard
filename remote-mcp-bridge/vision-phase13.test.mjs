import assert from 'node:assert/strict';
import { createServer as createNetServer } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startClaudeHttpGateway } from './claude-http.mjs';
import { startScreenStream } from './screen-stream.mjs';

async function freePort() {
  const server = createNetServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'td-vision-p13-'));
const gatewayPort = await freePort();
const streamPort = await freePort();
const previous = {
  gatewayPort: process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP_PORT,
  streamPort: process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_PORT,
  streamHost: process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_HOST,
  gatewayDisabled: process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP,
  gatewayToken: process.env.TUNNEL_DASHBOARD_CLAUDE_TOKEN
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
  process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE = '0';

  screen = await startScreenStream({
    dataRoot,
    captureJpeg: async () => Buffer.from('jpeg-frame-' + (++captures)),
    isBusy: () => false
  });
  screen.start({ fps: 6, quality: 45, maxWidth: 640 });
  shutdown = await startClaudeHttpGateway({ toolDefinitions: [], dataRoot, getScreenStream: () => screen });
  const token = (await fs.readFile(path.join(dataRoot, 'claude-connector-token.txt'), 'utf8')).trim();
  const base = 'http://127.0.0.1:' + gatewayPort;
  const headers = { authorization: 'Bearer ' + token };

  // Authentication: missing/invalid token
  const noAuth = await fetch(base + '/vision/status');
  assert.equal(noAuth.status, 401);
  const badAuth = await fetch(base + '/vision/stream', { headers: { authorization: 'Bearer wrongtoken' } });
  assert.equal(badAuth.status, 401);

  // Status metadata
  const status = await fetch(base + '/vision/status', { headers });
  assert.equal(status.status, 200);
  const statusBody = await status.json();
  assert.equal(statusBody.active, true);
  assert.equal(statusBody.transport, 'authenticated-http-mjpeg');
  assert.ok(typeof statusBody.frameSequence === 'number');

  // Frame delivery + metadata via latest
  const latest = await fetch(base + '/vision/latest', { headers });
  assert.equal(latest.status, 200);
  assert.ok(latest.headers.get('content-type').includes('image/jpeg'));
  assert.ok(latest.headers.get('x-frame-at'));
  assert.ok(latest.headers.get('x-frame-sequence'));
  const latestText = await latest.text();
  assert.match(latestText, /jpeg-frame-/);

  // Streaming carries frames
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
  assert.match(streamBytes, /jpeg-frame-/, 'remote stream must carry live frames');

  // Takeover stops stream
  screen.stop();
  const paused = await fetch(base + '/vision/stream', { headers });
  assert.equal(paused.status, 409, 'remote feed must stop when stream is stopped');

  // Return control resumes
  screen.start({ fps: 6, quality: 45, maxWidth: 640 });
  const resumed = await fetch(base + '/vision/latest', { headers });
  assert.equal(resumed.status, 200, 'remote feed must resume when stream is restarted');

  // Tunnel failure: upstream unreachable while reported active -> 502
  const originalBaseUrl = screen.baseUrl;
  const closedPort = await freePort();
  screen.baseUrl = 'http://127.0.0.1:' + closedPort;
  const failed = await fetch(base + '/vision/latest', { headers });
  assert.equal(failed.status, 502, 'gateway must report 502 when upstream tunnel is unavailable');
  screen.baseUrl = originalBaseUrl;

  console.log(JSON.stringify({ pass: true, checks: 12, captures, gatewayPort, streamPort }));
} finally {
  if (shutdown) await shutdown().catch(() => {});
  if (screen) await screen.shutdown().catch(() => {});
  await fs.rm(dataRoot, { recursive: true, force: true });
  for (const [key, value] of Object.entries({
    TUNNEL_DASHBOARD_CLAUDE_HTTP_PORT: previous.gatewayPort,
    TUNNEL_DASHBOARD_SCREEN_STREAM_PORT: previous.streamPort,
    TUNNEL_DASHBOARD_SCREEN_STREAM_HOST: previous.streamHost,
    TUNNEL_DASHBOARD_CLAUDE_HTTP: previous.gatewayDisabled,
    TUNNEL_DASHBOARD_CLAUDE_TOKEN: previous.gatewayToken
  })) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}