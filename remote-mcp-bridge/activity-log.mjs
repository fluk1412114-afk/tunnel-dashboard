import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_BYTES = 32 * 1024 * 1024;
// Keep archived history bounded; the newest archives win when the cap is exceeded.
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
let writeQueue = Promise.resolve();

function archivePathsFor(dir, stem, activeName) {
  return fs.readdir(dir).then(names => names
    .filter(name => name !== activeName && name.startsWith(stem + '.') && name.endsWith('.jsonl'))
    .map(name => path.join(dir, name)), () => []);
}

export async function pruneArchives(file, maxBytes = MAX_ARCHIVE_BYTES) {
  const dir = path.dirname(file);
  const stem = path.basename(file, path.extname(file));
  const candidates = await archivePathsFor(dir, stem, path.basename(file));
  const archives = [];
  for (const full of candidates) {
    const stat = await fs.stat(full).catch(() => null);
    if (stat?.isFile()) archives.push({ full, size: stat.size, at: stat.mtimeMs });
  }
  archives.sort((a, b) => b.at - a.at);
  let kept = 0;
  for (const item of archives) {
    kept += item.size;
    if (kept > maxBytes) await fs.rm(item.full, { force: true }).catch(() => {});
  }
}

export function appendRotatingJsonl(file, line) {
  const write = writeQueue.then(async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const stat = await fs.stat(file).catch(error => {
      if (error?.code === 'ENOENT') return null;
      throw error;
    });
    if (stat?.size >= MAX_BYTES) {
      const stem = path.basename(file, path.extname(file));
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      let archive = path.join(path.dirname(file), `${stem}.${stamp}.jsonl`);
      for (let suffix = 1; await fs.access(archive).then(() => true, error => {
        if (error?.code === 'ENOENT') return false;
        throw error;
      }); suffix++) archive = path.join(path.dirname(file), `${stem}.${stamp}-${suffix}.jsonl`);
      await fs.rename(file, archive);
      await pruneArchives(file);
    }
    await fs.appendFile(file, line, 'utf8');
  });
  writeQueue = write.catch(() => {});
  return write;
}
