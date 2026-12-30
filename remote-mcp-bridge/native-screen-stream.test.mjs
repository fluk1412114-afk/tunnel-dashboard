import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import jpeg from 'jpeg-js';
import { startScreenStream, encodeBgraFrameToJpeg } from './screen-stream.mjs';

const sample = Buffer.from([
  0, 0, 255, 255, 0, 255, 0, 255,
  255, 0, 0, 255, 255, 255, 255, 255
]);
const sampleJpeg = encodeBgraFrameToJpeg({ width: 2, height: 2, format: 'BGRA32', pixels: sample }, { quality: 90, maxWidth: 2 });
assert.equal(sampleJpeg[0], 0xff);
assert.equal(sampleJpeg[1], 0xd8);
const sampleDecoded = jpeg.decode(sampleJpeg);
assert.equal(sampleDecoded.width, 2);
assert.equal(sampleDecoded.height, 2);
assert.ok(sampleDecoded.data[0] > 200 && sampleDecoded.data[2] < 50, 'first pixel should be red');
// Second encode with different pixels must not reuse stale scratch data.
const other = encodeBgraFrameToJpeg({ width: 2, height: 2, format: 'BGRA32', pixels: Buffer.from([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]) }, { quality: 90, maxWidth: 2 });
const otherDecoded = jpeg.decode(other);
assert.ok(otherDecoded.data[2] > 200 && otherDecoded.data[0] < 50, 'second frame should be blue');
assert.ok(sampleDecoded.data[0] > 200, 'first frame result must not be affected');

const probe = createServer();
await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const { port } = probe.address();
await new Promise(resolve => probe.close(resolve));
process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_HOST = '127.0.0.1';
process.env.TUNNEL_DASHBOARD_SCREEN_STREAM_PORT = String(port);
process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE = '1';
process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE_PORT = '47631';
const stream = await startScreenStream({ dataRoot: process.env.TEMP, captureJpeg: async () => { throw new Error('legacy fallback should not be used in native test'); }, isBusy: () => false });
try {
  stream.start({ fps: 8, quality: 45, maxWidth: 640, background: false, adaptiveFps: false });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline && stream.snapshot().nativeFrames < 1) await new Promise(resolve => setTimeout(resolve, 100));
  await new Promise(resolve => setTimeout(resolve, 5000));
  const snapshot = stream.snapshot();
  assert.equal(snapshot.captureSource, 'native', JSON.stringify(snapshot));
  assert.ok(snapshot.nativeFrames >= 1, JSON.stringify(snapshot));
  assert.ok(snapshot.lastFrameBytes > 1000, JSON.stringify(snapshot));
  assert.ok(snapshot.nativeLastSequence >= 1);
  const latest = stream.latest();
  assert.ok(latest);
  assert.equal(latest.frame[0], 0xff);
  assert.equal(latest.frame[1], 0xd8);
  const decoded = jpeg.decode(latest.frame);
  // Scale follows the real display aspect ratio, so do not assume a 16:9 monitor.
  const expectedWidth = Math.min(snapshot.nativeFrameWidth, 640);
  const expectedHeight = Math.round(snapshot.nativeFrameHeight * expectedWidth / snapshot.nativeFrameWidth);
  assert.equal(decoded.width, expectedWidth);
  assert.equal(decoded.height, expectedHeight);
  const response = await fetch(`http://127.0.0.1:${port}/screen/latest`, { headers: { authorization: `Bearer ${stream.token}` } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /image\/jpeg/);
  assert.ok(Number(response.headers.get('x-frame-sequence')) >= 1);
  const body = Buffer.from(await response.arrayBuffer());
  assert.equal(body[0], 0xff);
  assert.equal(body[1], 0xd8);
  console.log(JSON.stringify({ pass: true, source: snapshot.captureSource, nativeFrames: snapshot.nativeFrames, sequence: snapshot.nativeLastSequence, resolution: `${decoded.width}x${decoded.height}`, jpegBytes: body.length, captureDurationMs: snapshot.lastCaptureDurationMs, endpointStatus: response.status }));
} finally {
  stream.stop();
  await stream.shutdown();
}







