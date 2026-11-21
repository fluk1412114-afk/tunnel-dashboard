import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_BYTES = 32 * 1024 * 1024;
let writeQueue = Promise.resolve();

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
    }
    await fs.appendFile(file, line, 'utf8');
  });
  writeQueue = write.catch(() => {});
  return write;
}