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
const realCli = path.join(root, 'scripts', 'td-memory.mjs');

test('installed fallback resolves writable memory and seeds defaults without overwriting user files', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'td-memory-path-'));
  try {
    const backend = path.join(temp, 'backend');
    await fs.mkdir(path.join(backend, 'runtime'), { recursive: true });
    await fs.writeFile(path.join(backend, 'runtime', 'node.exe'), '');
    await fs.mkdir(path.join(backend, 'scripts'), { recursive: true });
    await fs.cp(path.join(root, 'docs', 'ai-memory'), path.join(backend, 'docs', 'ai-memory'), { recursive: true });
    await fs.copyFile(realCli, path.join(backend, 'scripts', 'td-memory.mjs'));
    const cli = path.join(backend, 'scripts', 'td-memory.mjs');
    const appdata = path.join(temp, 'appdata');
    const env = { ...process.env, APPDATA: appdata };
    delete env.TUNNEL_DASHBOARD_MEMORY_PROJECT;
    const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args], { env })).stdout);

    const first = await run('memory_index');
    assert.ok(first.files.includes('architecture.md'));

    const input = path.join(temp, 'input.md');
    await fs.writeFile(input, '# Example\\n\\nFirst.\\n');
    await run('memory_create', '--file', 'example.md', '--input', input);
    const userMemory = path.join(appdata, 'TunnelDashboard', 'memory', 'docs', 'ai-memory', 'architecture.md');
    await fs.writeFile(userMemory, '# User architecture\\n');

    // Add a new default file and change a default file after seeding.
    await fs.writeFile(path.join(backend, 'docs', 'ai-memory', 'new-default.md'), '# New default\\n');
    await fs.writeFile(path.join(backend, 'docs', 'ai-memory', 'architecture.md'), '# Updated default\\n');

    const second = await run('memory_index');
    assert.ok(second.files.includes('example.md'));
    assert.ok(second.files.includes('new-default.md'));
    assert.equal(await fs.readFile(userMemory, 'utf8'), '# User architecture\\n');

    const persisted = await run('memory_read', '--file', 'example.md');
    assert.match(persisted.content, /First/);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});