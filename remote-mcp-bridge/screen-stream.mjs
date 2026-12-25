import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const BOUNDARY = 'tdframe';
const MAX_STREAM_MS = 10 * 60 * 1000;
const MAX_SUBSCRIBER_BUFFER = 2 * 1024 * 1024;

function isAuthorized(request, token) {
  const header = String(request.headers.authorization || '');
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return false;
  const supplied = Buffer.from(match[1], 'utf8');
  const expected = Buffer.from(token, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function loadToken(dataRoot) {
  const configured = process.env.TUNNEL_DASHBOARD_SCREEN_TOKEN?.trim();
  if (configured) return configured;

  await fs.mkdir(dataRoot, { recursive: true });
  const tokenPath = path.join(dataRoot, 'screen-stream-token.txt');
  try {
    const handle = await fs.open(tokenPath, 'wx', 0o600);
    const token = randomBytes(32).toString('hex');
    try { await handle.writeFile(token, 'utf8'); }
    finally { await handle.close(); }
    return token;
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    const token = (await fs.readFile(tokenPath, 'utf8')).trim();
    if (token.length < 32) throw new Error('Screen stream token file is invalid. Remove it and restart Bridge to generate a new token.');
    return token;
  }
}

export async function startScreenStream({ dataRoot, captureJpeg, isBusy = () => false }) {
  const host = process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_HOST || '127.0.0.1';
  const port = Number(process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_PORT || 38473);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid screen stream port.');

  const token = await loadToken(dataRoot);
  const baseUrl = `http://${host}:${port}`;
  const tokenFile = process.env.TUNNEL_DASHBOARD_SCREEN_TOKEN ? null : path.join(dataRoot, 'screen-stream-token.txt');
  const subscribers = new Set();
  const state = { active: false, background: false, fps: 8, targetFps: 8, adaptiveFps: true, slowCaptureStreak: 0, fastCaptureStreak: 0, quality: 60, maxWidth: 1648, framesCaptured: 0, framesSent: 0, framesUnchanged: 0, framesDropped: 0, bytesSent: 0, captureErrors: 0, lastCaptureDurationMs: 0, averageCaptureDurationMs: 0, lastCaptureError: null, lastFrameAt: null, frameSequence: 0 };
  const lastFrameBytes = () => lastFrame?.length || 0;
  let timer = null;
  let captureChain = Promise.resolve();
  let lastFrame = null;
  let lastHash = null;

  function snapshot() {
    return { ...state, subscribers: subscribers.size, lastFrameBytes: lastFrameBytes(), streamUrl: `${baseUrl}/screen/stream`, latestUrl: `${baseUrl}/screen/latest`, tokenFile };
  }

  function stopLoop() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
  }

  function endSubscriber(sub) {
    if (!subscribers.delete(sub)) return;
    clearTimeout(sub.maxTimer);
    if (!sub.res.writableEnded && !sub.res.destroyed) sub.res.end();
    if (subscribers.size === 0 && !state.background) stopLoop();
  }

  function sendFrame(sub, frame) {
    if (sub.res.writableEnded || sub.res.destroyed) { endSubscriber(sub); return; }
    // Drop frames for slow readers instead of buffering them in memory.
    if (sub.res.writableLength > MAX_SUBSCRIBER_BUFFER) { state.framesDropped++; return; }
    const header = Buffer.from(`--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\nX-Frame-Sequence: ${state.frameSequence}\r\nX-Frame-Captured-At: ${state.lastFrameAt || ''}\r\n\r\n`);
    sub.res.write(Buffer.concat([header, frame, Buffer.from('\r\n')]));
    state.framesSent++;
    state.bytesSent += frame.length;
  }

  // Serialize captures so the STA worker never gets overlapping frame requests.
  function captureAndBroadcast() {
    const run = captureChain.then(async () => {
      if (!state.active) return;
      const captureStartedAt = Date.now();
      try {
        const frame = await captureJpeg({ quality: state.quality, maxWidth: state.maxWidth });
        if (!Buffer.isBuffer(frame) || frame.length === 0) throw new Error('Screen capture returned an empty or invalid frame.');
        if (!state.active) return;
        state.framesCaptured++;
        state.frameSequence++;
        state.lastFrameAt = new Date().toISOString();
        state.lastCaptureError = null;
        lastFrame = frame;
        const hash = createHash('sha1').update(frame).digest('hex');
        if (hash === lastHash) { state.framesUnchanged++; return; }
        lastHash = hash;
        for (const sub of [...subscribers]) sendFrame(sub, frame);
      } catch (error) {
        state.captureErrors++;
        state.lastCaptureError = String(error?.message || error).slice(0, 300);
        throw error;
      } finally {
        state.lastCaptureDurationMs = Date.now() - captureStartedAt;
        state.averageCaptureDurationMs = state.averageCaptureDurationMs
          ? Math.round(state.averageCaptureDurationMs * 0.8 + state.lastCaptureDurationMs * 0.2)
          : state.lastCaptureDurationMs;
        if (state.adaptiveFps && state.active) {
          const targetInterval = 1000 / state.fps;
          if (state.lastCaptureDurationMs > targetInterval * 0.85) {
            state.slowCaptureStreak++;
            state.fastCaptureStreak = 0;
            if (state.slowCaptureStreak >= 3 && state.fps > 2) {
              state.fps = Math.max(2, state.fps - 1);
              state.slowCaptureStreak = 0;
            }
          } else if (state.lastCaptureDurationMs < targetInterval * 0.45) {
            state.fastCaptureStreak++;
            state.slowCaptureStreak = 0;
            if (state.fastCaptureStreak >= 8 && state.fps < Math.min(12, state.targetFps + 4)) {
              state.fps++;
              state.fastCaptureStreak = 0;
            }
          } else {
            state.slowCaptureStreak = 0;
            state.fastCaptureStreak = 0;
          }
        }
      }
    });
    captureChain = run.catch(error => { process.stderr.write('[remote] Screen stream capture failed: ' + String(error?.message || error) + '\n'); });
    return run;
  }

  function scheduleTick(delay) {
    if (timer || !state.active || (subscribers.size === 0 && !state.background)) return;
    const interval = Math.max(66, Math.round(1000 / state.fps));
    const startedAt = Date.now();
    timer = setTimeout(async () => {
      timer = null;
      if (!state.active || (subscribers.size === 0 && !state.background)) return;
      // Yield the single worker queue to interactive input so stream frames never delay clicks or keys.
      if (isBusy()) { scheduleTick(interval); return; }
      try { await captureAndBroadcast(); } catch { }
      scheduleTick(Math.max(10, interval - (Date.now() - startedAt)));
    }, delay ?? interval);
    timer.unref?.();
  }

  function start({ fps, quality, maxWidth, background = false, adaptiveFps = true } = {}) {
    state.active = true;
    state.background = Boolean(background);
    state.targetFps = Math.min(12, Math.max(2, fps ?? 8));
    state.fps = state.targetFps;
    state.adaptiveFps = Boolean(adaptiveFps);
    state.slowCaptureStreak = 0;
    state.fastCaptureStreak = 0;
    state.quality = Math.min(100, Math.max(20, quality ?? 60));
    state.maxWidth = Math.min(3840, Math.max(160, maxWidth ?? 1648));
    lastHash = null;
    if (subscribers.size > 0 || state.background) scheduleTick();
    return snapshot();
  }

  function latest() {
    if (!state.active || !lastFrame) return null;
    return { frame: lastFrame, capturedAt: state.lastFrameAt, ageMs: state.lastFrameAt ? Date.now() - Date.parse(state.lastFrameAt) : null, widthLimit: state.maxWidth, quality: state.quality };
  }

  async function refresh() {
    if (!state.active) return null;
    if (isBusy()) return latest();
    await captureAndBroadcast();
    return latest();
  }
  function stop() {
    state.active = false;
    state.background = false;
    stopLoop();
    for (const sub of [...subscribers]) endSubscriber(sub);
    lastFrame = null;
    lastHash = null;
    return snapshot();
  }

  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url || '/', baseUrl);
      if (url.pathname === '/health' && request.method === 'GET') {
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end(JSON.stringify({ status: 'ok', service: 'remote-mcp-bridge', stream: 'screen', active: state.active }));
        return;
      }
      if (!['/screen/stream', '/screen/latest'].includes(url.pathname)) {
        response.writeHead(404);
        response.end('Not found');
        return;
      }
      if (!isAuthorized(request, token)) {
        response.writeHead(401, { 'www-authenticate': 'Bearer', 'cache-control': 'no-store' });
        response.end('Unauthorized');
        return;
      }
      if (request.method !== 'GET') {
        response.writeHead(405, { allow: 'GET' });
        response.end('Method not allowed');
        return;
      }
      if (!state.active) {
        response.writeHead(409, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        response.end('Screen stream is not active. Call computer_stream_start first.');
        return;
      }
      if (url.pathname === '/screen/latest') {
        try {
          const maxAgeMs = Math.max(150, Math.round(1000 / state.fps) - 20);
          const age = state.lastFrameAt ? Date.now() - Date.parse(state.lastFrameAt) : Infinity;
          if (!lastFrame || age > maxAgeMs) await captureAndBroadcast();
          if (!state.active || !lastFrame) {
            response.writeHead(409, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
            response.end('Screen stream is not active.');
            return;
          }
          response.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': lastFrame.length, 'cache-control': 'no-store', 'x-frame-at': state.lastFrameAt, 'x-frame-sequence': String(state.frameSequence) });
          response.end(lastFrame);
        } catch (error) {
          process.stderr.write('[remote] Screen latest frame failed: ' + String(error?.message || error) + '\n');
          response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
          response.end('Screen capture failed.');
        }
        return;
      }
      response.writeHead(200, { 'content-type': `multipart/x-mixed-replace; boundary=${BOUNDARY}`, 'cache-control': 'no-store', connection: 'close' });
      response.setTimeout(0);
      const sub = { res: response, maxTimer: null };
      sub.maxTimer = setTimeout(() => endSubscriber(sub), MAX_STREAM_MS);
      sub.maxTimer.unref?.();
      subscribers.add(sub);
      response.on('close', () => endSubscriber(sub));
      response.on('error', () => endSubscriber(sub));
      const interval = Math.max(66, Math.round(1000 / state.fps));
      const age = state.lastFrameAt ? Date.now() - Date.parse(state.lastFrameAt) : Infinity;
      if (lastFrame && age <= interval) sendFrame(sub, lastFrame);
      else void captureAndBroadcast().catch(() => {});
      scheduleTick();
    } catch (error) {
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      response.end('Screen stream request failed.');
      process.stderr.write('[remote] Screen stream HTTP error: ' + String(error?.message || error) + '\n');
    }
  });
  server.requestTimeout = 15000;
  server.keepAliveTimeout = 5000;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  process.stderr.write(`[remote] Screen stream ready at ${baseUrl}/screen/stream (Bearer authentication enabled).\n`);

  const shutdown = async () => {
    stop();
    await new Promise(resolve => {
      let settled = false;
      const finish = () => { if (!settled) { settled = true; clearTimeout(timer); resolve(); } };
      const timer = setTimeout(finish, 2000);
      timer.unref?.();
      server.close(finish);
      try { server.closeAllConnections(); } catch { }
    });
  };

  return { start, stop, latest, refresh, snapshot, shutdown, baseUrl, token, tokenPath: tokenFile };
}
