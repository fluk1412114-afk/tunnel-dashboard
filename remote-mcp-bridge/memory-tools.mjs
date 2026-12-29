import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);

export function registerMemoryTools({ server, z, project }) {
  const cli = path.join(project, 'scripts', 'td-memory.mjs');
  async function run(command, options = {}, input) {
    let temporary;
    try {
      const args = [cli, command, '--root', project];
      for (const [key, value] of Object.entries(options)) {
        if (value !== undefined) args.push('--' + key, value);
      }
      if (input !== undefined) {
        temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'td-memory-'));
        const file = path.join(temporary, 'input');
        await fs.writeFile(file, input, 'utf8');
        args.push('--input', file);
      }
      const { stdout } = await execute(process.execPath, args, { timeout: 20000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
      return { content: [{ type: 'text', text: stdout.trim() }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: String(error.stderr || error.message).trim() }] };
    } finally {
      if (temporary) await fs.rm(temporary, { recursive: true, force: true });
    }
  }
  const file = z.string().min(1).max(160);
  const revision = z.string().regex(/^[a-f0-9]{64}$/);
  const markdown = z.string().min(1).max(1000000);
  const register = (name, description, schema, handler) => server.registerTool(name, { description, inputSchema: z.object(schema) }, handler);
  register('memory_index', 'List TD Central Memory documents.', {}, () => run('memory_index'));
  register('memory_search', 'Search TD memory documents by text.', { query: z.string().min(1).max(1000) }, ({ query }) => run('memory_search', { query }));
  register('memory_read', 'Read a memory document and its revision.', { file }, ({ file }) => run('memory_read', { file }));
  register('memory_create', 'Create a new Markdown document. Existing files are never replaced.', { file, content: markdown }, ({ file, content }) => run('memory_create', { file }, content));
  register('memory_update', 'Replace a document using its latest revision. Approved decisions require renewed user approval.', {
    file, content: markdown, revision, approval: z.string().min(1).max(1000).optional()
  }, ({ file, content, revision, approval }) => run('memory_update', { file, revision, approval }, content));
  register('handoff_read', 'Read the current handoff and its revision.', {}, () => run('handoff_read'));
  const list = z.array(z.string().min(1).max(4000)).max(200);
  register('handoff_write', 'Write a new handoff after completing the current one.', {
    revision, agent: z.string().min(1).max(200), date: z.string(), completed: list, remaining: list, files: list
  }, ({ revision, ...data }) => run('handoff_write', { revision }, JSON.stringify(data)));
  register('handoff_complete', 'Archive the active handoff using its latest revision.', { revision }, ({ revision }) => run('handoff_complete', { revision }));
  register('project_overview', 'Read the TD project overview and memory index.', {}, () => run('project_overview'));
  register('project_architecture', 'Read the TD architecture context.', {}, () => run('project_architecture'));
}