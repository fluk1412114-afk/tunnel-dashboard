import * as fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const installedBackend = fsSync.existsSync(path.join(scriptRoot, 'runtime', 'node.exe'));
const envMemoryProject = process.env.TUNNEL_DASHBOARD_MEMORY_PROJECT;
const rootDefault = envMemoryProject
  ? path.resolve(envMemoryProject)
  : (installedBackend
      ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'TunnelDashboard', 'memory')
      : scriptRoot);
const defaultMemoryBase = path.join(scriptRoot, 'docs', 'ai-memory');
const args = process.argv.slice(2);
const command = args.shift() ?? 'memory_index';
const opts = {};
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith('--') || args[i + 1] === undefined) throw Error('Expected --option value');
  opts[args[i].slice(2)] = args[i + 1];
}
const root = path.resolve(opts.root ?? rootDefault);
const base = path.join(root, 'docs', 'ai-memory');
const hash = s => createHash('sha256').update(s).digest('hex');
const read = f => fs.readFile(path.join(base, f), 'utf8');
const exists = async f => { try { await fs.access(path.join(base, f)); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } };
const safeFile = f => {
  if (!f || !/^(?:[a-z][a-z0-9-]*\.md|handoff\/(?:CURRENT|HISTORY)\.md|handoff\/sessions\/[a-z0-9-]+\.md|revisions\/[a-z][a-z0-9-]*-[a-f0-9]{64}\.md)$/.test(f)) throw Error('Invalid memory file');
  return f;
};
async function files() {
  const result = (await fs.readdir(base)).filter(x => x.endsWith('.md'));
  result.push('handoff/CURRENT.md', 'handoff/HISTORY.md');
  for (const f of await fs.readdir(path.join(base, 'handoff', 'sessions'))) {
    if (/^[a-z0-9-]+\.md$/.test(f)) result.push('handoff/sessions/' + f);
  }
  return result.sort();
}
async function replace(f, content) {
  const dest = path.join(base, safeFile(f));
  const tmp = dest + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(tmp, content, { flag: 'wx', encoding: 'utf8' });
    await fs.rename(tmp, dest);
  } finally { await fs.rm(tmp, { force: true }); }
}
async function locked(work) {
  const lock = path.join(base, '.write-lock');
  const deadline = Date.now() + 10000;
  for (;;) {
    try { await fs.mkdir(lock); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (Date.now() >= deadline) throw Error('Memory is locked; check for an active writer');
      await new Promise(r => setTimeout(r, 50));
    }
  }
  try { return await work(); } finally { await fs.rmdir(lock); }
}
async function snapshot(file, content) {
  const directory = path.join(base, 'revisions');
  await fs.mkdir(directory, { recursive: true });
  const name = file.slice(0, -3) + '-' + hash(content) + '.md';
  try { await fs.writeFile(path.join(directory, name), content, { flag: 'wx', encoding: 'utf8' }); }
  catch (e) { if (e.code !== 'EEXIST') throw e; }
  return 'revisions/' + name;
}
async function logChange(action, file, revision, previous) {
  const history = await read('change-history.md');
  await replace('change-history.md', history + '\n- ' + new Date().toISOString() + ' — ' + action + ' `' + file + '` (revision ' + revision + ').' + (previous ? ' [Previous version](' + previous + ')' : '') + '\n');
}
function markdown(s) {
  if (!/^# [^\r\n]+/m.test(s) || !s.trim()) throw Error('Markdown requires an H1');
  return s.endsWith('\n') ? s : s + '\n';
}
function requireRevision(content) {
  if (!opts.revision || hash(content) !== opts.revision) throw Error('Revision conflict; read and merge the latest file');
}
function handoff(data) {
  for (const key of ['agent', 'date', 'completed', 'remaining', 'files']) {
    if (data[key] === undefined) throw Error('Missing handoff field: ' + key);
  }
  if (typeof data.agent !== 'string' || !data.agent.trim() || /[\r\n]/.test(data.agent)) throw Error('Invalid agent');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date) || !Number.isFinite(Date.parse(data.date)) || new Date(data.date).toISOString().slice(0, 10) !== data.date) throw Error('Invalid date');
  for (const key of ['completed', 'remaining', 'files']) {
    if (!Array.isArray(data[key]) || data[key].some(x => typeof x !== 'string' || !x.trim() || /[\r\n]/.test(x))) throw Error('Invalid list: ' + key);
  }
  const list = a => a.length ? a.map(x => '- ' + x).join('\n') : '- None';
  return '# Current handoff\n\n- Agent: ' + data.agent + '\n- Date: ' + data.date + '\n- Status: active\n\n## Completed\n\n' + list(data.completed) + '\n\n## Remaining\n\n' + list(data.remaining) + '\n\n## Related files\n\n' + list(data.files) + '\n';
}
async function ensureDefaults() {
  if (path.resolve(defaultMemoryBase) === path.resolve(base)) return;
  if (!fsSync.existsSync(defaultMemoryBase)) return;
  await fs.mkdir(base, { recursive: true });
  await fs.cp(defaultMemoryBase, base, { recursive: true, force: false, errorOnExist: false });
}
async function main() {
  await ensureDefaults();
  if (command === '--help' || command === 'help') return {
    commands: ['memory_index', 'memory_search --query TEXT', 'memory_read --file FILE', 'memory_create --file FILE --input PATH', 'memory_update --file FILE --input PATH --revision HASH', 'handoff_read', 'handoff_write --input JSON_PATH --revision HASH', 'handoff_complete --revision HASH', 'project_overview', 'project_architecture'],
    note: 'Updating design-decisions.md requires --approval REFERENCE. Use --root PATH to select a project root.'
  };
  if (command === 'memory_index') return { files: await files() };
  if (command === 'memory_search') {
    if (!opts.query?.trim()) throw Error('Query required');
    const matches = [];
    for (const file of await files()) {
      const lines = (await read(file)).split(/\r?\n/);
      lines.forEach((line, i) => { if (line.toLowerCase().includes(opts.query.toLowerCase())) matches.push({ file, line: i + 1, text: line }); });
    }
    return { matches };
  }
  const readMap = { handoff_read: 'handoff/CURRENT.md', project_overview: 'index.md', project_architecture: 'architecture.md' };
  if (command === 'memory_read' || Object.hasOwn(readMap, command)) {
    const file = safeFile(readMap[command] ?? opts.file);
    const content = await read(file);
    return { file, revision: hash(content), content };
  }
  if (!['memory_create', 'memory_update', 'handoff_write', 'handoff_complete'].includes(command)) throw Error('Unknown command');
  return locked(async () => {
    if (command === 'handoff_write') {
      const current = await read('handoff/CURRENT.md');
      requireRevision(current);
      if (!current.includes('- Status: completed')) throw Error('Complete the current handoff before writing another');
      const content = handoff(JSON.parse(await fs.readFile(opts.input, 'utf8')));
      await replace('handoff/CURRENT.md', content);
      await logChange(command, 'handoff/CURRENT.md', hash(content));
      return { revision: hash(content) };
    }
    if (command === 'handoff_complete') {
      const current = await read('handoff/CURRENT.md');
      requireRevision(current);
      if (!current.includes('- Status: active')) throw Error('Handoff is not active');
      const id = hash(current);
      const file = 'handoff/sessions/' + id + '.md';
      const completed = current.replace('- Status: active', '- Status: completed');
      if (!(await exists(file))) await replace(file, completed);
      const history = await read('handoff/HISTORY.md');
      if (!history.includes('(' + 'sessions/' + id + '.md)')) await replace('handoff/HISTORY.md', history + '\n- [Completed handoff](sessions/' + id + '.md)\n');
      await replace('handoff/CURRENT.md', completed);
      await logChange(command, file, hash(completed));
      return { file, revision: hash(completed) };
    }
    const file = safeFile(opts.file);
    if (file.includes('/') || file === 'change-history.md') throw Error('Use handoff commands for handoff files; history is managed automatically');
    const present = await exists(file);
    if (command === 'memory_create' && present) throw Error('File already exists');
    let previous;
    if (command === 'memory_update') {
      if (!present) throw Error('File does not exist');
      previous = await read(file);
      requireRevision(previous);
    }
    if (file === 'design-decisions.md' && present && !opts.approval?.trim()) throw Error('Renewed user approval reference required');
    const content = markdown(await fs.readFile(opts.input, 'utf8'));
    const final = opts.approval ? content + '\nApproval reference: ' + opts.approval.replace(/[\r\n]/g, ' ') + '\n' : content;
    const prior = previous === undefined ? undefined : await snapshot(file, previous);
    await replace(file, final);
    await logChange(command, file, hash(final), prior);
    return { file, revision: hash(final), previous: prior };
  });
}
try { console.log(JSON.stringify(await main(), null, 2)); }
catch (e) { console.error(e.message); process.exitCode = 1; }