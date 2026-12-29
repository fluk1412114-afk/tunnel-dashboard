import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import * as z from 'zod/v4';
import { fileURLToPath } from 'node:url';
import { registerMemoryTools } from './memory-tools.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('registers memory tools and uses the shared store', async () => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'td-memory-tools-'));
  try {
    await fs.mkdir(path.join(project, 'scripts'));
    await fs.mkdir(path.join(project, 'docs'));
    await fs.copyFile(path.join(root, 'scripts', 'td-memory.mjs'), path.join(project, 'scripts', 'td-memory.mjs'));
    await fs.cp(path.join(root, 'docs', 'ai-memory'), path.join(project, 'docs', 'ai-memory'), { recursive: true });
    const tools = new Map();
    registerMemoryTools({ project, z, server: { registerTool(name, config, handler) { tools.set(name, { config, handler }); } } });
    assert.deepEqual([...tools.keys()], ['memory_index', 'memory_search', 'memory_read', 'memory_create', 'memory_update', 'handoff_read', 'handoff_write', 'handoff_complete', 'project_overview', 'project_architecture']);
    async function call(name, input = {}) {
      const tool = tools.get(name);
      const result = await tool.handler(tool.config.inputSchema.parse(input));
      return result.isError ? result : JSON.parse(result.content[0].text);
    }
    assert.ok((await call('memory_index')).files.includes('architecture.md'));
    await call('memory_create', { file: 'example.md', content: '# Example\n' });
    const first = await call('memory_read', { file: 'example.md' });
    const update = { file: 'example.md', content: '# Updated\n', revision: first.revision };
    assert.ok((await call('memory_update', update)).previous);
    assert.equal((await call('memory_update', update)).isError, true);
    assert.ok((await call('memory_search', { query: 'Updated' })).matches.length);
    assert.ok((await call('project_architecture')).content);
    assert.ok((await call('project_overview')).content);
    let current = await call('handoff_read');
    if (current.content.includes('- Status: active')) {
      await call('handoff_complete', { revision: current.revision });
      current = await call('handoff_read');
    }
    await call('handoff_write', { revision: current.revision, agent: 'Test', date: '2026-12-29', completed: ['Done'], remaining: [], files: ['example.md'] });
    current = await call('handoff_read');
    const archived = await call('handoff_complete', { revision: current.revision });
    assert.match((await call('memory_read', { file: archived.file })).content, /Agent: Test/);
    const decisions = await call('memory_read', { file: 'design-decisions.md' });
    assert.equal((await call('memory_update', { file: 'design-decisions.md', content: '# Changed', revision: decisions.revision })).isError, true);
  } finally { await fs.rm(project, { recursive: true, force: true }); }
});