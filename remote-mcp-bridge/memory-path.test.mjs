import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import * as z from 'zod/v4';
import { fileURLToPath } from 'node:url';
import { registerMemoryTools } from './memory-tools.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('memory tools use backend root for CLI and project root for memory', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'td-memory-path-tools-'));
  try {
    const backend = path.join(temp, 'backend');
    const memory = path.join(temp, 'memory');
    await fs.mkdir(path.join(backend, 'scripts'), { recursive: true });
    await fs.mkdir(path.join(memory, 'docs', 'ai-memory'), { recursive: true });
    await fs.copyFile(path.join(root, 'scripts', 'td-memory.mjs'), path.join(backend, 'scripts', 'td-memory.mjs'));
    await fs.cp(path.join(root, 'docs', 'ai-memory'), path.join(memory, 'docs', 'ai-memory'), { recursive: true });

    const tools = new Map();
    registerMemoryTools({
      project: memory,
      backendRoot: backend,
      z,
      server: { registerTool(name, config, handler) { tools.set(name, { config, handler }); } }
    });
    async function call(name, input = {}) {
      const tool = tools.get(name);
      const result = await tool.handler(tool.config.inputSchema.parse(input));
      return result.isError ? result : JSON.parse(result.content[0].text);
    }
    assert.ok((await call('memory_index')).files.includes('architecture.md'));
    await call('memory_create', { file: 'example.md', content: '# Example\\n' });
    assert.ok((await call('memory_search', { query: 'Example' })).matches.length);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});