import { createServer } from 'node:net';

const FRAME_MAGIC = 0x31444654;
const PROTOCOL_VERSION = 1;
const HEADER_BYTES = 48;

export async function startNativeCaptureIpc({
  host = '127.0.0.1',
  port = 47631,
  maxFrameBytes = 64 * 1024 * 1024,
  idleTimeoutMs = 5000,
  minFrameIntervalMs = 0,
  onFrame = () => {},
  onError = () => {}
} = {}) {
  if (typeof onFrame !== 'function' || typeof onError !== 'function') throw new TypeError('onFrame and onError must be functions');
  const stats = { clients: 0, activeClients: 0, frames: 0, bytes: 0, lastSequence: 0n, lastTimestampQpc: 0n, qpcFrequency: 0n, protocolErrors: 0, timeouts: 0, socketErrors: 0 };
  const sockets = new Set();
  const server = createServer(socket => {
    stats.clients++;
    stats.activeClients++;
    sockets.add(socket);
    socket.setNoDelay(true);
    if (idleTimeoutMs > 0) socket.setTimeout(idleTimeoutMs);
    let header = Buffer.alloc(HEADER_BYTES);
    let headerOffset = 0;
    let payloadBuffer = null; // Reused per connection; onFrame must consume pixels synchronously.
    let payload = null;
    let payloadOffset = 0;
    let metadata = null;
    let failed = false;
    let resumeTimer = null;
    let nextFrameAt = 0;
    const fail = error => {
      if (failed) return;
      failed = true;
      stats.protocolErrors++;
      onError(error);
      socket.destroy();
    };
    socket.on('timeout', () => {
      if (failed) return;
      failed = true;
      stats.timeouts++;
      onError(new Error(`Native capture IPC idle timeout after ${idleTimeoutMs}ms`));
      socket.destroy();
    });
    socket.on('close', () => {
      if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = null; }
      sockets.delete(socket);
      stats.activeClients = Math.max(0, stats.activeClients - 1);
    });
    socket.on('data', chunk => {
      let offset = 0;
      try {
        while (offset < chunk.length) {
          if (!payload) {
            const count = Math.min(HEADER_BYTES - headerOffset, chunk.length - offset);
            chunk.copy(header, headerOffset, offset, offset + count);
            headerOffset += count;
            offset += count;
            if (headerOffset < HEADER_BYTES) break;
            const magic = header.readUInt32LE(0);
            const version = header.readUInt32LE(4);
            const width = header.readUInt32LE(8);
            const height = header.readUInt32LE(12);
            const payloadBytes = header.readUInt32LE(16);
            const sequence = header.readBigUInt64LE(24);
            const timestampQpc = header.readBigUInt64LE(32);
            const qpcFrequency = header.readBigUInt64LE(40);
            if (magic !== FRAME_MAGIC || version !== PROTOCOL_VERSION) throw new Error('Unsupported native capture frame header');
            if (!width || !height || payloadBytes !== width * height * 4 || payloadBytes > maxFrameBytes) throw new Error('Invalid native capture frame dimensions or payload size');
            if (!qpcFrequency || (stats.qpcFrequency && stats.qpcFrequency !== qpcFrequency)) throw new Error('Invalid or changing QPC frequency');
            if (sequence !== stats.lastSequence + 1n) throw new Error(`Non-contiguous frame sequence: expected ${stats.lastSequence + 1n}, received ${sequence}`);
            metadata = { width, height, sequence, timestampQpc, qpcFrequency, format: 'BGRA32' };
            if (!payloadBuffer || payloadBuffer.length !== payloadBytes) payloadBuffer = Buffer.allocUnsafe(payloadBytes);
            payload = payloadBuffer;
            payloadOffset = 0;
            headerOffset = 0;
          }
          const count = Math.min(payload.length - payloadOffset, chunk.length - offset);
          chunk.copy(payload, payloadOffset, offset, offset + count);
          payloadOffset += count;
          offset += count;
          if (payloadOffset === payload.length) {
            stats.frames++;
            stats.bytes += payload.length;
            stats.lastSequence = metadata.sequence;
            stats.lastTimestampQpc = metadata.timestampQpc;
            stats.qpcFrequency = metadata.qpcFrequency;
            onFrame({ ...metadata, pixels: payload });
            payload = null;
            payloadOffset = 0;
            metadata = null;
            // Pace reads with TCP backpressure so a fast native sender blocks between frames instead of flooding the bridge.
            const interval = typeof minFrameIntervalMs === 'function' ? Number(minFrameIntervalMs()) || 0 : minFrameIntervalMs;
            if (interval > 0) {
              const now = Date.now();
              const wait = Math.max(0, nextFrameAt - now);
              nextFrameAt = Math.max(now, nextFrameAt) + interval;
              if (wait > 0) {
                socket.pause();
                resumeTimer = setTimeout(() => { resumeTimer = null; if (!socket.destroyed) socket.resume(); }, wait);
                resumeTimer.unref?.();
              }
            }
          }
        }
      } catch (error) {
        fail(error);
      }
    });
    socket.on('end', () => {
      if (headerOffset || payload) fail(new Error(`Truncated native capture stream (header=${headerOffset}, payload=${payloadOffset})`));
    });
    socket.on('error', error => {
      stats.socketErrors++;
      if (!failed) {
        failed = true;
        onError(error);
      }
      socket.destroy();
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const address = server.address();
  return {
    address,
    snapshot: () => ({ ...stats }),
    close: () => new Promise(resolve => {
      for (const socket of sockets) {
        try { socket.destroy(); } catch { }
      }
      sockets.clear();
      server.close(() => resolve());
    })
  };
}

