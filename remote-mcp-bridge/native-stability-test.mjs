import { createServer } from 'node:net';
import fs from 'node:fs/promises';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { startScreenStream } from './screen-stream.mjs';
import { sampleProcessMetrics, computeTrendSummary } from './native-resource-monitor.mjs';

function parseArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = process.argv.find(arg => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const durationSec = Math.max(5, Number(parseArg('duration', '600')));
const outputFile = path.resolve(parseArg('output', 'phase8-stability-metrics.json'));
const useNative = parseArg('native', '1') === '1';
const gcIntervalSec = Math.max(0, Number(parseArg('gc-interval', '60')));
const gcCheckpoints = [];

const probe = createServer();
await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const { port } = probe.address();
await new Promise(resolve => probe.close(resolve));

process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_HOST = '127.0.0.1';
process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_PORT = String(port);
process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE = useNative ? '1' : '0';
process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_PORT = process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_PORT || '47631';

const stream = await startScreenStream({
  dataRoot: process.env.TEMP,
  captureJpeg: async () => {
    throw new Error('Legacy fallback triggered during stability test');
  },
  isBusy: () => false
});

const samples = [];
let stopRequested = false;
const onSignal = () => { stopRequested = true; };
process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);

const startedAt = Date.now();
let prevFrames = 0;
let minFps = Infinity;
let maxFps = 0;
let httpOkCount = 0;
let httpErrCount = 0;
let jpegDecodeOk = 0;
let jpegDecodeErr = 0;
let lastSeq = 0;
let seqRegressions = 0;
let nextGcAt = gcIntervalSec;

try {
  stream.start({ fps: 8, quality: 45, maxWidth: 640, background: true, adaptiveFps: false });
  while (!stopRequested && (Date.now() - startedAt) < durationSec * 1000) {
    const tickStart = Date.now();
    const snap = stream.snapshot();
    const deltaFrames = snap.framesCaptured - prevFrames;
    prevFrames = snap.framesCaptured;
    if (deltaFrames > 0) {
      minFps = Math.min(minFps, deltaFrames);
      maxFps = Math.max(maxFps, deltaFrames);
    }
    if (snap.frameSequence < lastSeq) seqRegressions++;
    lastSeq = snap.frameSequence;

    let httpStatus = null;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/screen/latest`, {
        headers: { authorization: `Bearer ${stream.token}` },
        signal: AbortSignal.timeout(2000)
      });
      httpStatus = res.status;
      if (res.status === 200) {
        httpOkCount++;
        const buf = Buffer.from(await res.arrayBuffer());
        try {
          jpeg.decode(buf);
          jpegDecodeOk++;
        } catch {
          jpegDecodeErr++;
        }
      } else {
        httpErrCount++;
      }
    } catch {
      httpErrCount++;
    }

    const resources = await sampleProcessMetrics([process.pid, snap.nativePid]);
    samples.push({
      timestamp: new Date().toISOString(),
      elapsedSec: Math.round((Date.now() - startedAt) / 1000),
      source: snap.captureSource,
      frameSequence: snap.frameSequence,
      framesCaptured: snap.framesCaptured,
      nativeFrames: snap.nativeFrames,
      fpsSample: deltaFrames,
      framesDropped: snap.framesDropped,
      framesUnchanged: snap.framesUnchanged,
      captureErrors: snap.captureErrors,
      lastCaptureDurationMs: snap.lastCaptureDurationMs,
      averageCaptureDurationMs: snap.averageCaptureDurationMs,
      httpStatus,
      lastError: snap.lastCaptureError,
      nodeRssBytes: resources.nodeMemory.rssBytes,
      nodeHeapTotalBytes: resources.nodeMemory.heapTotalBytes,
      nodeHeapUsedBytes: resources.nodeMemory.heapUsedBytes,
      nodeExternalBytes: resources.nodeMemory.externalBytes,
      nodeArrayBuffersBytes: resources.nodeMemory.arrayBuffersBytes,
      nativeProcess: snap.nativePid ? (resources.processes[snap.nativePid] ?? null) : null
    });

    const elapsedSec = (Date.now() - startedAt) / 1000;
    if (gcIntervalSec > 0 && global.gc && elapsedSec >= nextGcAt) {
      const before = process.memoryUsage();
      global.gc();
      await new Promise(resolve => setImmediate(resolve));
      const after = process.memoryUsage();
      gcCheckpoints.push({ elapsedSec: Number(elapsedSec.toFixed(1)), before: { rssBytes: before.rss, heapUsedBytes: before.heapUsed, externalBytes: before.external, arrayBuffersBytes: before.arrayBuffers }, after: { rssBytes: after.rss, heapUsedBytes: after.heapUsed, externalBytes: after.external, arrayBuffersBytes: after.arrayBuffers } });
      nextGcAt += gcIntervalSec;
    }    const elapsedMs = Date.now() - tickStart;
    if (elapsedMs < 1000) await new Promise(r => setTimeout(r, 1000 - elapsedMs));
  }
} finally {
  process.off('SIGINT', onSignal);
  process.off('SIGTERM', onSignal);
  await stream.shutdown();
}

const totalElapsedSec = Math.max(1, (Date.now() - startedAt) / 1000);
const finalSnap = stream.snapshot();
const report = {
  startedAt: new Date(startedAt).toISOString(),
  finishedAt: new Date().toISOString(),
  configuredDurationSec: durationSec,
  actualDurationSec: Number(totalElapsedSec.toFixed(2)),
  stoppedEarly: stopRequested,
  source: finalSnap.captureSource,
  framesCaptured: finalSnap.framesCaptured,
  nativeFrames: finalSnap.nativeFrames,
  avgFps: Number((finalSnap.framesCaptured / totalElapsedSec).toFixed(2)),
  minFps: Number.isFinite(minFps) ? minFps : 0,
  maxFps,
  seqRegressions,
  httpOkCount,
  httpErrCount,
  jpegDecodeOk,
  jpegDecodeErr,
  gcEnabled: Boolean(global.gc),
  gcCheckpoints,
  trend: computeTrendSummary(samples.map(s => ({ timestamp: s.timestamp, nodeMemory: { rssBytes: s.nodeRssBytes, heapUsedBytes: s.nodeHeapUsedBytes } }))),
  samples
};

await fs.writeFile(outputFile, JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify({ ...report, samples: `[${samples.length} samples written to ${outputFile}]` }, null, 2));
