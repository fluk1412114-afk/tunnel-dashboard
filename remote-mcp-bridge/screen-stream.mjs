import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { startNativeCaptureIpc } from './native-capture-ipc.mjs';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';

const BOUNDARY = 'tdframe';
const MAX_STREAM_MS = 10 * 60 * 1000;
const MAX_SUBSCRIBER_BUFFER = 2 * 1024 * 1024;
const BRIDGE_DIR = path.dirname(fileURLToPath(import.meta.url));
let rgbaScratch = null;
let resizeColumnCache = { key: '', offsets: null };
let resizeRowCache = { key: '', offsets: null };

function resizeOffsets(cache, key, count, sourceSize, stride) {
  if (cache.key === key) return cache.offsets;
  const offsets = new Int32Array(count);
  for (let i = 0; i < count; i++) offsets[i] = Math.min(sourceSize - 1, Math.floor(i * sourceSize / count)) * stride;
  cache.key = key;
  cache.offsets = offsets;
  return offsets;
}

export function encodeBgraFrameToJpeg(frame, { quality = 60, maxWidth = 1648 } = {}) {
  if (!frame || frame.format !== 'BGRA32' || !Buffer.isBuffer(frame.pixels)) throw new TypeError('Expected a BGRA32 native frame.');
  const { width, height, pixels } = frame;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || pixels.length !== width * height * 4) throw new Error('Invalid native frame dimensions or pixel buffer.');
  const outputWidth = Math.min(width, Math.max(1, Math.round(maxWidth || width)));
  const outputHeight = Math.max(1, Math.round(height * outputWidth / width));
  // Reuse one scratch buffer; jpeg.encode reads it synchronously before returning.
  const rgbaBytes = outputWidth * outputHeight * 4;
  if (!rgbaScratch || rgbaScratch.length !== rgbaBytes) rgbaScratch = Buffer.allocUnsafe(rgbaBytes);
  const rgba = rgbaScratch;
  const columnOffsets = resizeOffsets(resizeColumnCache, `${width}:${outputWidth}`, outputWidth, width, 4);
  const rowOffsets = resizeOffsets(resizeRowCache, `${width}:${height}:${outputWidth}:${outputHeight}`, outputHeight, height, width * 4);
  const outputRowBytes = outputWidth * 4;
  // Nearest-neighbor resize + BGRA to RGB. jpeg-js reads only RGB, so alpha is not written.
  for (let y = 0; y < outputHeight; y++) {
    const sourceRow = rowOffsets[y];
    let target = y * outputRowBytes;
    for (let x = 0; x < outputWidth; x++) {
      const source = sourceRow + columnOffsets[x];
      rgba[target] = pixels[source + 2];
      rgba[target + 1] = pixels[source + 1];
      rgba[target + 2] = pixels[source];
      target += 4;
    }
  }
  return jpeg.encode({ data: rgba, width: outputWidth, height: outputHeight }, Math.min(100, Math.max(20, quality))).data;
}

// Dashboard Settings choice (default native); TUNNEL_DASHBOARD_NATIVE_CAPTURE=0/1 overrides it.
export function nativeCaptureEnabled(dataRoot) {
  const override = process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE;
  if (override === '0') return false;
  if (override === '1') return true;
  try { return JSON.parse(readFileSync(path.join(dataRoot, 'dashboard-settings.json'), 'utf8')).nativeCaptureEnabled !== false; } catch { return true; }
}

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
  const state = { active: false, background: false, captureSource: 'legacy', nativeFrames: 0, nativeLastSequence: 0, nativeLastQpc: null, nativeFrameWidth: 0, nativeFrameHeight: 0, fps: 8, targetFps: 8, adaptiveFps: true, slowCaptureStreak: 0, fastCaptureStreak: 0, quality: 60, maxWidth: 1648, framesCaptured: 0, framesSent: 0, framesUnchanged: 0, framesDropped: 0, bytesSent: 0, captureErrors: 0, lastCaptureDurationMs: 0, averageCaptureDurationMs: 0, lastCaptureError: null, lastFrameAt: null, frameSequence: 0 };
  const lastFrameBytes = () => lastFrame?.length || 0;
  let timer = null;
  let captureChain = Promise.resolve();
  let lastFrame = null;
  let lastHash = null;
  let nativeIpc = null;
  let nativeChild = null;
  let nativeStarting = false;
  let nativeMode = false;
  let nativeStopping = false;
  let nativeStopPromise = null;
  let nativeRawPixels = null;
  let nativeRawFrame = null;
  let nativeRawEncoded = false;

  function recordNativeFrameMetadata(frame, capturedAt) {
    state.framesCaptured++;
    state.frameSequence = Number(frame.sequence);
    state.lastFrameAt = capturedAt;
    state.lastCaptureError = null;
    state.captureSource = 'native';
    state.nativeFrames++;
    state.nativeLastSequence = Number(frame.sequence);
    state.nativeLastQpc = frame.timestampQpc.toString();
    state.nativeFrameWidth = frame.width;
    state.nativeFrameHeight = frame.height;
  }

  function encodeNativeRawFrame(broadcast) {
    if (!nativeRawFrame || nativeRawEncoded) return;
    const encoded = encodeBgraFrameToJpeg(nativeRawFrame, { quality: state.quality, maxWidth: state.maxWidth });
    nativeRawEncoded = true;
    lastFrame = encoded;
    const hash = createHash('sha1').update(encoded).digest('hex');
    if (hash === lastHash) { state.framesUnchanged++; return; }
    lastHash = hash;
    if (broadcast) for (const sub of [...subscribers]) sendFrame(sub, lastFrame);
  }

  function handleNativeFrame(frame) {
    if (!nativeMode || !state.active) return;
    try {
      const startedAt = Date.now();
      const pixels = frame.pixels;
      const capturedAt = new Date().toISOString();
      recordNativeFrameMetadata(frame, capturedAt);
      if (nativeRawPixels && nativeRawPixels.length === pixels.length && nativeRawPixels.equals(pixels)) {
        state.framesUnchanged++;
      } else {
        if (!nativeRawPixels || nativeRawPixels.length !== pixels.length) nativeRawPixels = Buffer.allocUnsafe(pixels.length);
        pixels.copy(nativeRawPixels);
        nativeRawFrame = { ...frame, pixels: nativeRawPixels };
        nativeRawEncoded = false;
        // Encode right away only for the first frame or a live MJPEG viewer; other frames encode on demand in latest().
        if (subscribers.size > 0 || !lastFrame) encodeNativeRawFrame(true);
      }
      state.lastCaptureDurationMs = Date.now() - startedAt;
      state.averageCaptureDurationMs = state.averageCaptureDurationMs
        ? Math.round(state.averageCaptureDurationMs * 0.8 + state.lastCaptureDurationMs * 0.2)
        : state.lastCaptureDurationMs;
    } catch (error) { disableNative(error); }
  }

  function stopNativeWorker() {
    nativeMode = false;
    nativeStarting = false;
    nativeRawPixels = null;
    nativeRawFrame = null;
    nativeRawEncoded = false;
    const child = nativeChild;
    nativeChild = null;
    if (child && child.exitCode === null && !child.killed) { try { child.kill(); } catch { } }
    const ipc = nativeIpc;
    nativeIpc = null;
    state.captureSource = 'legacy';
    if (ipc || !nativeStopPromise) {
      nativeStopping = true;
      const previous = nativeStopPromise || Promise.resolve();
      const run = previous.then(() => (ipc ? ipc.close() : undefined)).catch(() => {}).finally(() => {
        if (nativeStopPromise === run) { nativeStopPromise = null; nativeStopping = false; }
      });
      nativeStopPromise = run;
    }
    return nativeStopPromise || Promise.resolve();
  }

  async function startNativeWorker() {
    if (nativeStarting || nativeMode || !state.active) return;
    nativeStarting = true;
    // Wait for a previous stop to release the IPC port before binding it again.
    if (nativeStopPromise) await nativeStopPromise;
    if (!state.active || nativeStopping) { nativeStarting = false; return; }
    const port = Number(process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_PORT || 47631);
    const executable = process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_EXE
      || path.resolve(BRIDGE_DIR, '..', 'experiments', 'blood-native-capture', 'live-service', 'td-native-live.exe');
    try {
      if (!await fs.stat(executable).then(stat => stat.isFile()).catch(() => false)) throw new Error('Native capture executable is missing: ' + executable);
      nativeIpc = await startNativeCaptureIpc({
        host: '127.0.0.1', port,
        minFrameIntervalMs: () => Math.max(66, Math.round(1000 / (state.fps || 8))),
        onFrame: handleNativeFrame,
        onError: error => disableNative(error)
      });
      const child = spawn(executable, [], { cwd: path.dirname(executable), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      nativeChild = child;
      child.stderr?.on('data', chunk => process.stderr.write('[remote] Native capture: ' + String(chunk).slice(0, 1000)));
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
      if (!state.active || nativeStopping) { await stopNativeWorker(); return; }
      nativeMode = true;
      nativeStarting = false;
      state.captureSource = 'native';
      process.stderr.write('[remote] Native screen capture connected via loopback IPC.\n');
      child.once('close', (code, signal) => {
        if (nativeChild !== child || nativeStopping) return;
        nativeChild = null;
        nativeMode = false;
        nativeStarting = false;
        state.lastCaptureError = 'Native capture process exited (' + code + ', ' + signal + '); using legacy capture.';
        process.stderr.write('[remote] ' + state.lastCaptureError + '\n');
        void stopNativeWorker();
        if (state.active && subscribers.size > 0) scheduleTick(0);
      });
    } catch (error) {
      nativeStarting = false;
      nativeMode = false;
      state.captureSource = 'legacy';
      state.lastCaptureError = 'Native capture unavailable: ' + String(error?.message || error).slice(0, 240);
      process.stderr.write('[remote] ' + state.lastCaptureError + '\n');
      if (nativeChild || nativeIpc) await stopNativeWorker();
      if (state.active && subscribers.size > 0) scheduleTick(0);
    }
  }

  function disableNative(error) {
    if (!nativeMode && !nativeStarting) return;
    state.lastCaptureError = 'Native capture failed; using legacy capture: ' + String(error?.message || error).slice(0, 200);
    process.stderr.write('[remote] ' + state.lastCaptureError + '\n');
    void stopNativeWorker();
    if (state.active && subscribers.size > 0) scheduleTick(0);
  }

  function snapshot() {
    return { ...state, nativePid: nativeChild?.pid ?? null, subscribers: subscribers.size, lastFrameBytes: lastFrameBytes(), streamUrl: `${baseUrl}/screen/stream`, latestUrl: `${baseUrl}/screen/latest`, tokenFile };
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
    if (subscribers.size === 0) {
      stopLoop();
      void stopNativeWorker();
    }
  }

  function sendFrame(sub, frame) {
    if (sub.res.writableEnded || sub.res.destroyed) { endSubscriber(sub); return; }
    // Drop frames for slow readers instead of buffering them in memory.
    if (sub.res.writableLength > MAX_SUBSCRIBER_BUFFER) { state.framesDropped++; return; }
    sub.res.write(`--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\nX-Frame-Sequence: ${state.frameSequence}\r\nX-Frame-Captured-At: ${state.lastFrameAt || ''}\r\n\r\n`);
    sub.res.write(frame);
    sub.res.write('\r\n');
    state.framesSent++;
    state.bytesSent += frame.length;
  }

  // Serialize captures so the STA worker never gets overlapping frame requests.
  function captureAndBroadcast() {
    if (nativeMode || nativeStarting) return Promise.resolve(latest());
    const run = captureChain.then(async () => {
      if (!state.active || nativeMode || nativeStarting) return;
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
    if (timer || !state.active || nativeMode || nativeStarting || subscribers.size === 0) return;
    const interval = Math.max(66, Math.round(1000 / state.fps));
    const startedAt = Date.now();
    timer = setTimeout(async () => {
      timer = null;
      if (!state.active || subscribers.size === 0) return;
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
    nativeRawEncoded = false;
    // Native capture runs only for live MJPEG streaming. Background perception for a Computer Use session captures on demand, so no continuous GPU/CPU work happens while idle.
    if (background) void stopNativeWorker();
    else if (nativeCaptureEnabled(dataRoot)) void startNativeWorker();
    else void stopNativeWorker();
    if (subscribers.size > 0) scheduleTick();
    return snapshot();
  }

  function latest() {
    if (!state.active) return null;
    if (nativeMode && nativeRawFrame && !nativeRawEncoded) {
      const startedAt = Date.now();
      try {
        encodeNativeRawFrame(false);
        state.lastCaptureDurationMs = Date.now() - startedAt;
        state.averageCaptureDurationMs = state.averageCaptureDurationMs
          ? Math.round(state.averageCaptureDurationMs * 0.8 + state.lastCaptureDurationMs * 0.2)
          : state.lastCaptureDurationMs;
      } catch (error) { disableNative(error); }
    }
    if (!lastFrame) return null;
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
    void stopNativeWorker();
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
          latest();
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
      if (!nativeMode && !nativeStarting && nativeCaptureEnabled(dataRoot)) void startNativeWorker();
      latest();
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
    await stopNativeWorker();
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





