import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_SKILL_BYTES = 128 * 1024;
const MAX_RETURN_CHARS = 40000;
const cache = new Map();
let lastDiscovery = null;

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}

function parseFrontmatter(source, fallbackName) {
  const match = /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source);
  const metadata = {};
  if (match) {
    const lines = match[1].split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const item = /^([a-zA-Z][\w-]*)\s*:\s*(.*)$/.exec(lines[index]);
      if (!item) continue;
      let value = item[2].trim();
      if (value === '>' || value === '|') {
        const folded = [];
        while (index + 1 < lines.length && /^\s+/.test(lines[index + 1])) folded.push(lines[++index].trim());
        value = folded.join(value === '>' ? ' ' : '\n');
      }
      metadata[item[1]] = value.replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return {
    name: metadata.name || fallbackName,
    description: metadata.description || '',
    metadata,
    body: match ? source.slice(match[0].length) : source
  };
}

function skillRoots(project, bridge, dataRoot) {
  return [
    path.join(project, '.agents', 'skills'),
    path.join(project, 'skills'),
    path.join(bridge, 'skills'),
    path.join(dataRoot, 'skills')
  ].map(value => path.resolve(value));
}

async function discover(project, bridge, dataRoot) {
  const roots = skillRoots(project, bridge, dataRoot);
  const found = new Map();
  for (const root of roots) {
    let entries;
    try { entries = await fs.readdir(root, { withFileTypes: true }); }
    catch (error) { if (error?.code === 'ENOENT') continue; throw error; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const skillFile = path.join(root, entry.name, 'SKILL.md');
      try {
        const realRoot = await fs.realpath(root);
        const realFile = await fs.realpath(skillFile);
        if (!isInside(realRoot, realFile)) continue;
        const stat = await fs.stat(realFile);
        if (!stat.isFile() || stat.size > MAX_SKILL_BYTES) continue;
        const cached = cache.get(realFile);
        let parsed;
        if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) parsed = cached.parsed;
        else {
          const source = await fs.readFile(realFile, 'utf8');
          parsed = parseFrontmatter(source, entry.name);
          cache.set(realFile, { mtimeMs: stat.mtimeMs, size: stat.size, parsed });
        }
        const key = String(parsed.name || entry.name).toLowerCase();
        if (!found.has(key)) found.set(key, {
          name: parsed.name,
          description: parsed.description,
          path: realFile,
          root,
          size: stat.size,
          modifiedAt: stat.mtime.toISOString()
        });
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error?.code)) throw error;
      }
    }
  }
  lastDiscovery = { at: new Date().toISOString(), roots, count: found.size };
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function readSkill(skill) {
  const source = await fs.readFile(skill.path, 'utf8');
  return { ...skill, content: source.slice(0, MAX_RETURN_CHARS), truncated: source.length > MAX_RETURN_CHARS };
}

function textResult(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}
function errorResult(message) {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

export function registerSkillsTools(server, { project, bridge, dataRoot, schema }) {
  const roots = skillRoots(project, bridge, dataRoot);
  server.registerTool('skills_list', {
    title: 'List available Skills',
    description: 'Discover installed SKILL.md guides from the project, Bridge, and user Skills folders. Returns names and short descriptions without loading full instructions.',
    inputSchema: schema.object({ refresh: schema.boolean().optional() }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ refresh = false } = {}) => {
    if (refresh) cache.clear();
    try {
      const skills = await discover(project, bridge, dataRoot);
      return textResult({ count: skills.length, roots, skills: skills.map(({ name, description, size, modifiedAt }) => ({ name, description, size, modifiedAt })), discovery: lastDiscovery });
    } catch (error) { return errorResult(String(error?.message || error)); }
  });

  server.registerTool('skills_get', {
    title: 'Load a Skill',
    description: 'Load the complete instructions from one installed SKILL.md by its name. Only reads files inside approved Skills roots.',
    inputSchema: schema.object({ name: schema.string().min(1).max(100) }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ name }) => {
    try {
      const skills = await discover(project, bridge, dataRoot);
      const skill = skills.find(item => item.name.toLowerCase() === name.trim().toLowerCase());
      if (!skill) return errorResult('Skill not found: ' + name);
      return textResult(await readSkill(skill));
    } catch (error) { return errorResult(String(error?.message || error)); }
  });

  server.registerTool('skills_search', {
    title: 'Search Skills',
    description: 'Find installed Skills by matching a query against their name, description, and instruction text. Returns concise matches; use skills_get to load full instructions.',
    inputSchema: schema.object({ query: schema.string().min(1).max(300), limit: schema.number().int().min(1).max(20).optional() }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ query, limit = 8 }) => {
    try {
      const skills = await discover(project, bridge, dataRoot);
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      const matches = [];
      for (const skill of skills) {
        const source = (await fs.readFile(skill.path, 'utf8')).toLowerCase();
        const haystack = (skill.name + ' ' + skill.description + ' ' + source).toLowerCase();
        const score = terms.reduce((sum, term) => sum + (haystack.includes(term) ? 1 : 0), 0);
        if (score) matches.push({ name: skill.name, description: skill.description, score });
      }
      matches.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
      return textResult({ query, matches: matches.slice(0, limit), totalMatches: matches.length });
    } catch (error) { return errorResult(String(error?.message || error)); }
  });

  server.registerTool('skills_reload', {
    title: 'Refresh Skills index',
    description: 'Clear the in-memory Skills metadata cache and rediscover installed SKILL.md files. Does not modify Skill files.',
    inputSchema: schema.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => {
    cache.clear();
    try {
      const skills = await discover(project, bridge, dataRoot);
      return textResult({ refreshed: true, count: skills.length, names: skills.map(skill => skill.name), discovery: lastDiscovery });
    } catch (error) { return errorResult(String(error?.message || error)); }
  });
}