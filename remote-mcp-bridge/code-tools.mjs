import fs from 'node:fs/promises';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.next', 'coverage']);

export function registerCodeTools({ server, z, safePath, textResult, errorResult }) {
  server.registerTool('edit_block', {
    description: 'Replace an exact text block in a UTF-8 file. oldString must match exactly (including whitespace).',
    inputSchema: z.object({
      path: z.string(),
      oldString: z.string(),
      newString: z.string(),
      replaceAll: z.boolean().default(false)
    }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ path: p, oldString, newString, replaceAll = false }) => {
    try {
      const target = await safePath(p, true);
      const content = await fs.readFile(target, 'utf8');
      if (!content.includes(oldString)) return errorResult(new Error('oldString not found in file.'));
      const count = content.split(oldString).length - 1;
      if (!replaceAll && count > 1) return errorResult(new Error(`oldString matches ${count} times; set replaceAll=true or make it unique.`));
      const updated = replaceAll ? content.split(oldString).join(newString) : content.replace(oldString, newString);
      await fs.writeFile(target, updated, 'utf8');
      return textResult({ edited: target, replacements: replaceAll ? count : 1 });
    } catch (e) { return errorResult(e); }
  });

  server.registerTool('replace_content', {
    description: 'Regex-replace text in a UTF-8 file. Pattern is a JavaScript regex string.',
    inputSchema: z.object({
      path: z.string(),
      pattern: z.string().min(1),
      replacement: z.string(),
      flags: z.string().optional()
    }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ path: p, pattern, replacement, flags = 'g' }) => {
    try {
      const target = await safePath(p, true);
      const content = await fs.readFile(target, 'utf8');
      const re = new RegExp(pattern, flags.includes('g') ? flags : flags + 'g');
      let n = 0;
      const updated = content.replace(re, (...m) => { n++; return replacement.replace(/\$(\d+)/g, (_, i) => m[Number(i)] ?? ''); });
      await fs.writeFile(target, updated, 'utf8');
      return textResult({ edited: target, replacements: n });
    } catch (e) { return errorResult(e); }
  });

  server.registerTool('replace_in_files', {
    description: 'Apply one regex replacement across multiple UTF-8 files.',
    inputSchema: z.object({
      paths: z.array(z.string()).min(1).max(50),
      pattern: z.string().min(1),
      replacement: z.string(),
      flags: z.string().optional()
    }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ paths, pattern, replacement, flags = 'g' }) => {
    const results = [];
    for (const p of paths) {
      try {
        const target = await safePath(p, true);
        const content = await fs.readFile(target, 'utf8');
        const re = new RegExp(pattern, flags.includes('g') ? flags : flags + 'g');
        let n = 0;
        const updated = content.replace(re, () => { n++; return replacement; });
        if (n > 0) await fs.writeFile(target, updated, 'utf8');
        results.push({ path: target, replacements: n });
      } catch (e) {
        results.push({ path: p, error: String(e?.message || e) });
      }
    }
    return textResult(results);
  });

  async function walk(dir, depth, out, maxDepth) {
    if (depth > maxDepth) return;
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (SKIP_DIRS.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full, depth + 1, out, maxDepth);
      else if (e.isFile()) out.push(full);
    }
  }

  server.registerTool('search_for_pattern', {
    description: 'Search a regex pattern across files under a directory. Returns file:line matches (capped).',
    inputSchema: z.object({
      root: z.string().optional(),
      pattern: z.string().min(1),
      fileGlob: z.string().optional(),
      maxResults: z.number().int().min(1).max(500).optional()
    }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ root = '.', pattern, fileGlob, maxResults = 100 }) => {
    try {
      const base = await safePath(root, true);
      const files = [];
      await walk(base, 0, files, 8);
      const re = new RegExp(pattern);
      const matches = [];
      for (const f of files) {
        if (fileGlob && !f.endsWith(fileGlob.replace('*', ''))) continue;
        let content;
        try { content = await fs.readFile(f, 'utf8'); } catch { continue; }
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (re.test(lines[i])) {
            matches.push(`${f}:${i + 1}: ${lines[i].slice(0, 300)}`);
            if (matches.length >= maxResults) break;
          }
          re.lastIndex = 0;
        }
        if (matches.length >= maxResults) break;
      }
      return textResult(matches.length ? matches.join('\n') : 'No matches.');
    } catch (e) { return errorResult(e); }
  });

  server.registerTool('find_file', {
    description: 'Find files whose name matches a substring or regex under a directory.',
    inputSchema: z.object({
      root: z.string().optional(),
      namePattern: z.string().min(1),
      maxResults: z.number().int().min(1).max(500).optional()
    }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ root = '.', namePattern, maxResults = 100 }) => {
    try {
      const base = await safePath(root, true);
      const files = [];
      await walk(base, 0, files, 8);
      const re = new RegExp(namePattern);
      const out = files.filter(f => re.test(path.basename(f))).slice(0, maxResults);
      return textResult(out.length ? out.join('\n') : 'No files found.');
    } catch (e) { return errorResult(e); }
  });
}
