import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createJsonlRecordReader } from '../incremental-jsonl.mjs';

test('JSONL reader parses the initial tail once and then reads appended records', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'td-jsonl-incremental-'));
  const file = path.join(root, 'activity.jsonl');
  const reader = createJsonlRecordReader();
  try {
    await fs.writeFile(file, '{"n":1}\n{"n":2}\n', 'utf8');
    assert.deepEqual(await reader.read(file, 1024, 10), [{ n: 1 }, { n: 2 }]);
    await fs.appendFile(file, '{"n":3}\n', 'utf8');
    assert.deepEqual(await reader.read(file, 1024, 10), [{ n: 1 }, { n: 2 }, { n: 3 }]);
  } finally {
    reader.clear();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('JSONL reader buffers partial lines until the newline arrives', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'td-jsonl-partial-'));
  const file = path.join(root, 'events.jsonl');
  const reader = createJsonlRecordReader();
  try {
    await fs.writeFile(file, '{"n":1}\n', 'utf8');
    assert.deepEqual(await reader.read(file, 1024, 10), [{ n: 1 }]);
    await fs.appendFile(file, '{"n":2}', 'utf8');
    assert.deepEqual(await reader.read(file, 1024, 10), [{ n: 1 }]);
    await fs.appendFile(file, '\n', 'utf8');
    assert.deepEqual(await reader.read(file, 1024, 10), [{ n: 1 }, { n: 2 }]);
  } finally {
    reader.clear();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('JSONL reader detects truncation and bounds its in-memory history', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'td-jsonl-rotate-'));
  const file = path.join(root, 'events.jsonl');
  const reader = createJsonlRecordReader();
  try {
    await fs.writeFile(file, '{"n":1}\n{"n":2}\n{"n":3}\n', 'utf8');
    assert.deepEqual(await reader.read(file, 1024, 2), [{ n: 2 }, { n: 3 }]);
    await fs.writeFile(file, '{"n":9}\n', 'utf8');
    assert.deepEqual(await reader.read(file, 1024, 2), [{ n: 9 }]);
  } finally {
    reader.clear();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('JSONL reader tails files larger than maxBytes and continues reading appended records', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'td-jsonl-max-bytes-'));
  const file = path.join(root, 'large.jsonl');
  const reader = createJsonlRecordReader();
  try {
    const initial = Array.from({ length: 20 }, (_, n) => JSON.stringify({ n: n + 1, value: 'abcdefghij' })).join('\n') + '\n';
    await fs.writeFile(file, initial, 'utf8');

    const first = await reader.read(file, 120, 10);
    assert.ok(Buffer.byteLength(initial, 'utf8') > 120, 'fixture must exceed maxBytes');
    assert.ok(first.length > 0 && first.length <= 10);
    assert.equal(first.at(-1).n, 20);
    assert.ok(first[0].n > 1, 'initial read should contain only the valid tail within maxBytes');

    await fs.appendFile(file, JSON.stringify({ n: 21, value: 'next' }) + '\n', 'utf8');
    assert.equal((await reader.read(file, 120, 10)).at(-1).n, 21);

    await fs.appendFile(file, JSON.stringify({ n: 22, value: 'next' }) + '\n', 'utf8');
    await fs.appendFile(file, JSON.stringify({ n: 23, value: 'next' }) + '\n', 'utf8');
    const continued = await reader.read(file, 120, 10);
    assert.deepEqual(continued.slice(-2).map(record => record.n), [22, 23]);
  } finally {
    reader.clear();
    await fs.rm(root, { recursive: true, force: true });
  }
});
