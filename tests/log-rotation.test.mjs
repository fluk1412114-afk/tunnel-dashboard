import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pruneArchives } from '../remote-mcp-bridge/activity-log.mjs';

test('pruneArchives keeps the newest archives under the size cap and never touches the active log', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'td-rotation-'));
  try {
    const active = path.join(dir, 'api-requests.jsonl');
    await fs.writeFile(active, 'current');
    const names = [
      'api-requests.2026-01-01T00-00-00-000Z.jsonl',
      'api-requests.2026-01-02T00-00-00-000Z.jsonl',
      'api-requests.2026-01-03T00-00-00-000Z.jsonl'
    ];
    for (const [index, name] of names.entries()) {
      await fs.writeFile(path.join(dir, name), 'x'.repeat(100 + index));
      await fs.utimes(path.join(dir, name), new Date('2026-01-0' + (index + 1)), new Date('2026-01-0' + (index + 1)));
    }
    await pruneArchives(active, 250);
    assert.deepEqual((await fs.readdir(dir)).sort(), [
      'api-requests.2026-01-02T00-00-00-000Z.jsonl',
      'api-requests.2026-01-03T00-00-00-000Z.jsonl',
      'api-requests.jsonl'
    ]);
    assert.equal(await fs.readFile(active, 'utf8'), 'current');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
