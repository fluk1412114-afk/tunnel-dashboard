const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const { appendRotatingJsonl } = await import('../../remote-mcp-bridge/activity-log.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'td-activity-rotation-'));
  const file = path.join(dir, 'activity.jsonl');
  try {
    await fs.writeFile(file, '');
    await fs.truncate(file, 32 * 1024 * 1024);
    await Promise.all([
      appendRotatingJsonl(file, '{"tool":"one"}\n'),
      appendRotatingJsonl(file, '{"tool":"two"}\n')
    ]);
    const files = await fs.readdir(dir);
    const archives = files.filter(name => name !== 'activity.jsonl' && name.startsWith('activity.') && name.endsWith('.jsonl'));
    assert.equal(archives.length, 1);
    assert.equal((await fs.stat(path.join(dir, archives[0]))).size, 32 * 1024 * 1024);
    const active = (await fs.readFile(file, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(active.map(row => row.tool), ['one', 'two']);
    console.log('PASS: activity log rotates at 32 MiB, preserves archive, and serializes concurrent writes');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });