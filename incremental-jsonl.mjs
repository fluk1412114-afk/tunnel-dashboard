import fs from 'node:fs/promises';

async function readTail(handle, maxBytes) {
  const stat = await handle.stat();
  const length = Math.min(stat.size, maxBytes);
  const start = Math.max(0, stat.size - length);
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, start);
  let text = buffer.subarray(0, bytesRead).toString('utf8');
  if (start > 0) {
    const newline = text.indexOf(String.fromCharCode(10));
    text = newline >= 0 ? text.slice(newline + 1) : '';
  }
  return { text, end: start + bytesRead };
}

export function createJsonlRecordReader() {
  const cache = new Map();

  async function read(file, maxBytes, maxRecords) {
    let state = cache.get(file);
    let handle;
    try {
      handle = await fs.open(file, 'r');
      const stat = await handle.stat();
      const identity = [stat.dev, stat.ino, stat.birthtimeMs].join(':');
      if (!state || state.identity !== identity || stat.size < state.offset || stat.size - state.offset > maxBytes) {
        const { text: raw, end } = await readTail(handle, maxBytes);
        const parts = raw.split(String.fromCharCode(10));
        const pending = raw.endsWith(String.fromCharCode(10)) ? '' : (parts.pop() || '');
        if (raw.endsWith(String.fromCharCode(10))) parts.pop();
        const records = [];
        for (const line of parts) {
          if (!line) continue;
          try { records.push(JSON.parse(line)); } catch {}
        }
        state = { identity, offset: end, pending, records: records.slice(-maxRecords) };
        cache.set(file, state);
        return state.records;
      }

      const length = Math.max(0, stat.size - state.offset);
      if (length) {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, state.offset);
        const raw = state.pending + buffer.subarray(0, bytesRead).toString('utf8');
        const parts = raw.split(String.fromCharCode(10));
        state.pending = parts.pop() || '';
        for (const line of parts) {
          if (!line) continue;
          try { state.records.push(JSON.parse(line)); } catch {}
        }
        if (state.records.length > maxRecords) state.records.splice(0, state.records.length - maxRecords);
        state.offset += bytesRead;
      }
      return state.records;
    } catch (error) {
      if (error?.code === 'ENOENT') {
        cache.delete(file);
        return [];
      }
      return state?.records || [];
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  return { read, clear: () => cache.clear() };
}
