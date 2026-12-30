import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LspClient } from './lsp-client.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
function resolveLanguageServer() {
  const candidates = [];
  if (process.env.TUNNEL_DASHBOARD_LSP_TS_SERVER) candidates.push(process.env.TUNNEL_DASHBOARD_LSP_TS_SERVER);
  const binName = process.platform === 'win32' ? 'typescript-language-server.cmd' : 'typescript-language-server';
  candidates.push(path.join(__dir, 'node_modules', '.bin', binName));
  candidates.push(path.join(os.homedir(), '.serena', 'language_servers', 'static', 'TypeScriptLanguageServer', 'ts-lsp', 'node_modules', '.bin', binName));
  for (const c of candidates) {
    try { if (c && existsSync(c)) return c; } catch {}
  }
  // fs may not be required; use sync check via fs module imported above? fs is promises; use accessSync via node:fs.
  return null;
}
const DEFAULT_SERVER = resolveLanguageServer();

let client = null;
let rootPath = process.env.TUNNEL_DASHBOARD_PROJECT || process.cwd();

function textResult(value) { return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] }; }
function errorResult(error) { return { isError: true, content: [{ type: 'text', text: String(error?.message || error) }] }; }

async function ensureClient() {
  if (!DEFAULT_SERVER) throw new Error('TypeScript language server not found. Set TUNNEL_DASHBOARD_LSP_TS_SERVER or install dependencies.');
  if (client && client.initialized) return client;
  client = new LspClient(DEFAULT_SERVER, ['--stdio'], rootPath);
  await client.start(rootPath);
  return client;
}

function uriToPath(uri) { try { return fileURLToPath(uri); } catch { return uri; } }

function positionToOffset(content, pos) {
  // Convert a 0-based LSP Position to a UTF-16 code-unit offset in content (\n line endings).
  const lines = content.split('\n');
  let offset = 0;
  for (let i = 0; i < pos.line && i < lines.length; i++) offset += lines[i].length + 1;
  offset += Math.min(pos.character, (lines[pos.line] || '').length);
  return offset;
}

async function applyWorkspaceEdit(edit) {
  const changes = edit?.changes || {};
  const docChanges = edit?.documentChanges || [];
  // Group edits by file uri.
  const byUri = new Map();
  for (const [uri, edits] of Object.entries(changes)) {
    if (!byUri.has(uri)) byUri.set(uri, []);
    byUri.get(uri).push(...(edits || []));
  }
  for (const dc of docChanges) {
    if (!dc.textDocument?.uri) continue;
    if (!byUri.has(dc.textDocument.uri)) byUri.set(dc.textDocument.uri, []);
    byUri.get(dc.textDocument.uri).push(...(dc.edits || []));
  }
  let fileCount = 0;
  for (const [uri, edits] of byUri.entries()) {
    const fp = uriToPath(uri);
    // Path guard: only files inside the project root may be written by a workspace edit.
    const resolvedRoot = path.resolve(rootPath);
    const resolvedFp = path.resolve(fp);
    const relative = path.relative(resolvedRoot, resolvedFp);
    if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('Workspace edit target is outside project root: ' + fp);
    }
    let content;
    try { content = await fs.readFile(fp, 'utf8'); } catch { content = ''; }
    // Compute offsets once from the original text, then apply in descending order
    // so earlier offsets stay valid.
    const withOffsets = edits.map(e => ({
      start: positionToOffset(content, e.range.start),
      end: positionToOffset(content, e.range.end),
      newText: e.newText || ''
    })).sort((a, b) => b.start - a.start || b.end - a.end);
    let result = content;
    for (const e of withOffsets) {
      result = result.slice(0, e.start) + e.newText + result.slice(e.end);
    }
    await fs.writeFile(fp, result, 'utf8');
    fileCount++;
  }
  return fileCount;
}

export function registerLspTools({ server, z }) {
  server.registerTool('lsp_status', {
    description: 'Show LSP client status for the TypeScript/JavaScript language server.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => {
    return textResult({ running: !!client?.initialized, available: !!DEFAULT_SERVER, root: rootPath, server: DEFAULT_SERVER });
  });

  server.registerTool('lsp_start', {
    description: 'Start the TypeScript/JavaScript language server (lower RAM than Serena).',
    inputSchema: z.object({ root: z.string().optional() }),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async ({ root }) => {
    try {
      if (root) rootPath = root;
      await ensureClient();
      return textResult({ started: true, root: rootPath });
    } catch (e) { return errorResult(e); }
  });

  server.registerTool('lsp_stop', {
    description: 'Stop the language server.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => {
    try { if (client) await client.stop(); client = null; return textResult({ stopped: true }); }
    catch (e) { return errorResult(e); }
  });

  server.registerTool('lsp_document_symbols', {
    description: 'List symbols (classes, functions, variables) in a TS/JS file.',
    inputSchema: z.object({ path: z.string() }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ path: p }) => {
    try {
      const c = await ensureClient();
      const syms = await c.documentSymbols(p);
      return textResult(syms);
    } catch (e) { return errorResult(e); }
  });

  server.registerTool('lsp_references', {
    description: 'Find all references to a symbol at a given position (0-based line/character).',
    inputSchema: z.object({ path: z.string(), line: z.number().int().min(0), character: z.number().int().min(0) }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ path: p, line, character }) => {
    try {
      const c = await ensureClient();
      const refs = await c.references(p, line, character);
      return textResult((refs || []).map(r => `${uriToPath(r.uri)}:${r.range.start.line + 1}:${r.range.start.character}`));
    } catch (e) { return errorResult(e); }
  });

  server.registerTool('lsp_rename', {
    description: 'Rename a symbol at a position across the project. Applies edits to files.',
    inputSchema: z.object({ path: z.string(), line: z.number().int().min(0), character: z.number().int().min(0), newName: z.string().min(1) }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ path: p, line, character, newName }) => {
    try {
      const c = await ensureClient();
      const edit = await c.rename(p, line, character, newName);
      const n = await applyWorkspaceEdit(edit);
      return textResult({ renamed: true, filesChanged: n });
    } catch (e) { return errorResult(e); }
  });

  server.registerTool('lsp_diagnostics', {
    description: 'Get diagnostics (errors/warnings) for a TS/JS file.',
    inputSchema: z.object({ path: z.string() }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ path: p }) => {
    try {
      const c = await ensureClient();
      // Trigger open to populate diagnostics
      const text = await fs.readFile(p, 'utf8');
      await c.openDocument(p, text);
      // Allow server a moment to publish
      await new Promise(r => setTimeout(r, 500));
      return textResult(c.getDiagnostics(p));
    } catch (e) { return errorResult(e); }
  });

  server.registerTool('lsp_hover', {
    description: 'Get hover info (type/documentation) for a symbol at a position.',
    inputSchema: z.object({ path: z.string(), line: z.number().int().min(0), character: z.number().int().min(0) }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ path: p, line, character }) => {
    try {
      const c = await ensureClient();
      const info = await c.hover(p, line, character);
      return textResult(info);
    } catch (e) { return errorResult(e); }
  });
}
