import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'scripts', 'td-memory.mjs');

test('memory revisions, concurrent writers, approvals and handoffs', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'td-memory-'));
  try {
    await fs.mkdir(path.join(temp, 'docs'));
    await fs.cp(path.join(root, 'docs', 'ai-memory'), path.join(temp, 'docs', 'ai-memory'), { recursive: true });
    const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--root', temp])).stdout);
    const input = path.join(temp, 'input.md');
    await fs.writeFile(input, '# Example\n\nFirst version.\n');
    await run('memory_create', '--file', 'example.md', '--input', input);
    await assert.rejects(run('memory_create', '--file', 'example.md', '--input', input));
    const first = await run('memory_read', '--file', 'example.md');
    await fs.writeFile(input, '# Example\n\nSecond version.\n');
    const writes = await Promise.allSettled([1, 2].map(() => run('memory_update', '--file', 'example.md', '--input', input, '--revision', first.revision)));
    assert.equal(writes.filter(x => x.status === 'fulfilled').length, 1);
    const saved = writes.find(x => x.status === 'fulfilled').value.previous;
    assert.equal((await run('memory_read', '--file', saved)).content, first.content);
    assert.equal((await run('memory_search', '--query', 'Second version')).matches.length, 1);
    const decisions = await run('memory_read', '--file', 'design-decisions.md');
    await assert.rejects(run('memory_update', '--file', 'design-decisions.md', '--input', input, '--revision', decisions.revision));
    await assert.rejects(run('memory_read', '--file', '../README.md'));
    const current = await run('handoff_read');
    if (current.content.includes('- Status: active')) await run('handoff_complete', '--revision', current.revision);
    const completed = await run('handoff_read');
    const data = path.join(temp, 'handoff.json');
    await fs.writeFile(data, JSON.stringify({ agent: 'Test', date: '2026-12-29', completed: ['Done'], remaining: [], files: ['example.md'] }));
    await run('handoff_write', '--input', data, '--revision', completed.revision);
    const active = await run('handoff_read');
    const archived = await run('handoff_complete', '--revision', active.revision);
    const session = await run('memory_read', '--file', archived.file);
    assert.match(session.content, /Status: completed/);
    assert.match(session.content, /Agent: Test/);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});