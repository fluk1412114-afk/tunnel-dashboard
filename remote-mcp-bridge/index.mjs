import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { registerUpstreamTools } from './upstreams.mjs';

const USER = os.userInfo().username;
const PROFILE = process.env.USERPROFILE || os.homedir();
const PROJECT = 'C:\\Project';
const META_ROOT = path.join(PROFILE, '.agents', 'skills', 'meta');
const ALLOWED_ROOTS = [
  PROJECT,
  path.join(PROFILE, 'Documents'),
  path.join(PROFILE, 'Desktop'),
  path.join(PROFILE, 'Downloads'),
  path.join(PROFILE, 'Claude')
].map(p => path.resolve(p));
const server = new McpServer({ name: 'remote', version: '1.0.0' });
const USAGE_FILE = path.join(process.env.APPDATA || path.join(PROFILE, 'AppData', 'Roaming'), 'TunnelDashboard', 'usage.jsonl');
const ACTIVITY_FILE = path.join(process.env.APPDATA || path.join(PROFILE, 'AppData', 'Roaming'), 'TunnelDashboard', 'activity.jsonl');
const SESSION_USAGE_FILE = path.join(process.env.APPDATA || path.join(PROFILE, 'AppData', 'Roaming'), 'TunnelDashboard', 'session-usage.json');
const SESSION_STARTED_AT = new Date().toISOString();
await fs.mkdir(path.dirname(SESSION_USAGE_FILE), { recursive: true });
try {
  const sessionHandle = await fs.open(SESSION_USAGE_FILE, 'wx');
  try { await sessionHandle.writeFile(JSON.stringify({ startedAt: SESSION_STARTED_AT, inputTokens: 0, outputTokens: 0, totalTokens: 0 }), 'utf8'); }
  finally { await sessionHandle.close(); }
} catch (error) {
  if (error?.code !== 'EEXIST') throw error;
}

// Store only minimal, redacted operation metadata for the dashboard. Never store file contents or tool results.
function buildActivityDetails(name, args) {
  const input = args?.[0] && typeof args[0] === 'object' ? args[0] : {};
  const toolName = String(name).split('__').at(-1);
  const rawPath = input.path || input.file_path || input.relative_path;
  const filePath = typeof rawPath === 'string' ? rawPath.slice(0, 1200) : '';
  if (['run_powershell', 'execute_shell_command', 'start_process'].includes(toolName)) {
    const command = String(input.command || '')
      .replace(/(Bearer\s+)[^\s"']+/gi, '$1[REDACTED]')
      .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|client[_-]?secret)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1[REDACTED]')
      .replace(/((?:--?|\/)(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|client[_-]?secret)\s+)(?:"[^"]*"|'[^']*'|[^\s]+)/gi, '$1[REDACTED]')
      .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
      .slice(0, 5000);
    return { kind: 'command', label: 'คำสั่งที่รัน', command, cwd: String(input.cwd || PROJECT).slice(0, 1200) };
  }
  if (['read_file', 'read_multiple_files'].includes(toolName)) {
    const paths = Array.isArray(input.paths) ? input.paths : [filePath];
    return { kind: 'file', action: 'read', label: 'อ่านไฟล์', path: paths.filter(Boolean).map(value => String(value).slice(0, 1200)).join('\n') };
  }
  if (['write_file', 'create_text_file'].includes(toolName)) return { kind: 'file', action: 'write', label: 'เขียนไฟล์', path: filePath };
  if (['edit_block', 'replace_content', 'replace_in_files'].includes(toolName)) return { kind: 'file', action: 'edit', label: 'แก้ไขไฟล์', path: filePath || 'ไฟล์ในโปรเจกต์' };
  if (['list_directory', 'list_dir'].includes(toolName)) return { kind: 'directory', action: 'list', label: 'ดูรายการในโฟลเดอร์', path: filePath || '.' };
  if (toolName === 'create_directory') return { kind: 'directory', action: 'create', label: 'สร้างโฟลเดอร์', path: filePath };
  if (toolName === 'move_file') return { kind: 'file', action: 'move', label: 'ย้ายไฟล์', path: String(input.source || '') + '\n-> ' + String(input.destination || '') };
  return null;
}
const registerTool = server.registerTool.bind(server);
server.registerTool = (name, config, handler) => registerTool(name, config, async (...args) => {
  const started = Date.now();
  const startedAt = new Date().toISOString();
  const callId = randomUUID();
  const details = buildActivityDetails(name, args);
  const recordActivity = async (status, durationMs = 0) => { try { await fs.mkdir(path.dirname(ACTIVITY_FILE), { recursive: true }); await fs.appendFile(ACTIVITY_FILE, JSON.stringify({ at: new Date().toISOString(), startedAt, callId, tool: name, status, durationMs, ...(details ? { details } : {}) }) + '\n', 'utf8'); } catch { } };
  await recordActivity('doing');
  const inputChars = Buffer.byteLength(JSON.stringify(args) || '', 'utf8');
  let outputChars = 0;
  let outcome = 'success';
  try {
    const result = await handler(...args);
    if (result?.isError) outcome = 'error';
    const outputText = Array.isArray(result?.content) ? result.content.filter(item => item?.type === 'text').map(item => String(item.text || '')).join(' ') : '';
    outputChars = Buffer.byteLength(outputText, 'utf8');
    return result;
  } catch (error) {
    outcome = 'error';
    throw error;
  } finally {
    try { const session = JSON.parse(await fs.readFile(SESSION_USAGE_FILE, 'utf8')); session.inputTokens=(Number(session.inputTokens)||0)+Math.ceil(inputChars/4); session.outputTokens=(Number(session.outputTokens)||0)+Math.ceil(outputChars/4); session.totalTokens=session.inputTokens+session.outputTokens; await fs.writeFile(SESSION_USAGE_FILE,JSON.stringify(session),'utf8'); } catch { }
    await recordActivity(outcome === 'error' ? 'error' : 'done', Date.now() - started);
    try {
      await fs.mkdir(path.dirname(USAGE_FILE), { recursive: true });
      await fs.appendFile(USAGE_FILE, JSON.stringify({
        at: new Date().toISOString(),
        tool: name,
        durationMs: Date.now() - started,
        inputTokensEstimate: Math.ceil(inputChars / 4),
        outputTokensEstimate: Math.ceil(outputChars / 4),
        totalTokensEstimate: Math.ceil((inputChars + outputChars) / 4),
        outcome
      }) + '\n', 'utf8');
    } catch {
      // Usage tracking must never interrupt a Remote tool call.
    }
  }
});
const psScript = fileURLToPath(new URL('./desktop.ps1', import.meta.url));

function isInside(root, candidate) {
  const rel = path.relative(root, candidate);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}
async function safePath(input, mustExist = false) {
  const resolved = path.resolve(input);
  let actual = resolved;
  try { actual = await fs.realpath(resolved); }
  catch (e) {
    if (mustExist) throw new Error(`Path does not exist: ${resolved}`);
    const parent = await fs.realpath(path.dirname(resolved));
    actual = path.join(parent, path.basename(resolved));
  }
  if (!ALLOWED_ROOTS.some(root => isInside(root, actual))) {
    throw new Error('Access denied: path is outside approved user folders.');
  }
  return actual;
}
function textResult(value) { return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] }; }
function errorResult(error) { return { isError: true, content: [{ type: 'text', text: String(error?.message || error) }] }; }
async function runPowerShell(command, cwd = PROJECT, timeoutMs = 30000, extraEnv = {}) {
  const working = await safePath(cwd, true);
  return await new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'RemoteSigned', '-Command', command], {
      cwd: working, windowsHide: true, env: { ...process.env, ...extraEnv }
    });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { stdout = (stdout + d).slice(-24000); });
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-12000); });
    const timer = setTimeout(() => { child.kill(); reject(new Error(`PowerShell timed out after ${timeoutMs} ms`)); }, timeoutMs);
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => { clearTimeout(timer); resolve({ exitCode: code, stdout, stderr }); });
  });
}
async function desktopAction(action, options = {}) {
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'RemoteSigned', '-File', psScript, '-Action', action];
  if (options.x !== undefined) args.push('-X', String(options.x));
  if (options.y !== undefined) args.push('-Y', String(options.y));
  if (options.delta !== undefined) args.push('-Delta', String(options.delta));
  if (options.button) args.push('-Button', options.button);
  if (options.outputPath) args.push('-OutputPath', options.outputPath);
  return await new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', args, { windowsHide: true, env: { ...process.env, REMOTE_BRIDGE_TEXT: options.text || '', REMOTE_BRIDGE_KEY: options.key || '' } });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => stdout += d); child.stderr.on('data', d => stderr += d);
    const timer = setTimeout(() => { child.kill(); reject(new Error('Desktop action timed out')); }, 15000);
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => { clearTimeout(timer); if (code) reject(new Error(stderr || stdout || `PowerShell exit ${code}`)); else resolve(stdout.trim()); });
  });
}

server.registerTool('system_info', { description: 'Read basic Windows system, user, Node.js and memory information.', inputSchema: z.object({}), annotations: { readOnlyHint: true, openWorldHint: false } }, async () => textResult({ platform: os.platform(), release: os.release(), hostname: os.hostname(), user: USER, node: process.version, cwd: process.cwd(), totalMemory: os.totalmem(), freeMemory: os.freemem() }));

server.registerTool('list_directory', { description: 'List files and folders inside approved user folders or C:\\Project.', inputSchema: z.object({ path: z.string() }), annotations: { readOnlyHint: true, openWorldHint: false } }, async ({ path: p }) => { try { const target = await safePath(p, true); const entries = await fs.readdir(target, { withFileTypes: true }); return textResult(await Promise.all(entries.map(async e => { const full = path.join(target, e.name); let size = null; try { if (e.isFile()) size = (await fs.stat(full)).size; } catch { } return { name: e.name, type: e.isDirectory() ? 'directory' : 'file', size }; }))); } catch (e) { return errorResult(e); } });

server.registerTool('read_file', { description: 'Read a UTF-8 text file from approved user folders or C:\\Project. Avoid secrets and credential stores.', inputSchema: z.object({ path: z.string(), maxChars: z.number().int().min(1).max(50000).optional() }), annotations: { readOnlyHint: true, openWorldHint: false } }, async ({ path: p, maxChars = 20000 }) => { try { const target = await safePath(p, true); const content = await fs.readFile(target, 'utf8'); return textResult(content.slice(0, maxChars) + (content.length > maxChars ? `\n...[truncated ${content.length - maxChars} chars]` : '')); } catch (e) { return errorResult(e); } });

server.registerTool('write_file', { description: 'Create or overwrite a UTF-8 text file in approved user folders or C:\\Project. This changes files; confirm the intended path and content with the user.', inputSchema: z.object({ path: z.string(), content: z.string(), overwrite: z.boolean().default(false) }), annotations: { destructiveHint: true, openWorldHint: false } }, async ({ path: p, content, overwrite }) => { try { const target = await safePath(p, false); try { await fs.access(target); if (!overwrite) throw new Error('File already exists. Set overwrite=true only when replacement is intended.'); } catch (e) { if (e.message.includes('File already exists')) throw e; } await fs.writeFile(target, content, 'utf8'); return textResult({ written: target, bytes: Buffer.byteLength(content) }); } catch (e) { return errorResult(e); } });

server.registerTool('create_directory', { description: 'Create a directory inside approved user folders or C:\\Project.', inputSchema: z.object({ path: z.string() }), annotations: { destructiveHint: true, openWorldHint: false } }, async ({ path: p }) => { try { const target = await safePath(p, false); await fs.mkdir(target, { recursive: true }); return textResult({ created: target }); } catch (e) { return errorResult(e); } });

server.registerTool('run_powershell', { description: 'Run a PowerShell command as the signed-in Windows user (not elevated). This can change system state, install software, or delete data. Review the exact command before execution.', inputSchema: z.object({ command: z.string().min(1).max(12000), cwd: z.string().optional(), timeoutMs: z.number().int().min(1000).max(120000).optional() }), annotations: { destructiveHint: true, openWorldHint: true } }, async ({ command, cwd = PROJECT, timeoutMs = 30000 }) => { try { return textResult(await runPowerShell(command, cwd, timeoutMs)); } catch (e) { return errorResult(e); } });

server.registerTool('desktop_screenshot', { description: 'Capture the full Windows virtual desktop as a PNG image.', inputSchema: z.object({}), annotations: { readOnlyHint: true, openWorldHint: false } }, async () => { const file = path.join(os.tmpdir(), `remote-bridge-${process.pid}-${Date.now()}.png`); try { await desktopAction('Screenshot', { outputPath: file }); const data = await fs.readFile(file); return { content: [{ type: 'image', data: data.toString('base64'), mimeType: 'image/png' }] }; } catch (e) { return errorResult(e); } finally { await fs.rm(file, { force: true }).catch(() => { }); } });

server.registerTool('desktop_click', { description: 'Click a point on the Windows desktop. Coordinates are physical screen pixels.', inputSchema: z.object({ x: z.number().int(), y: z.number().int(), button: z.enum(['left', 'right', 'middle']).default('left') }), annotations: { destructiveHint: true, openWorldHint: false } }, async ({ x, y, button }) => { try { return textResult(await desktopAction('Click', { x, y, button })); } catch (e) { return errorResult(e); } });

server.registerTool('desktop_scroll', { description: 'Scroll the Windows desktop at a screen coordinate. Positive delta scrolls up; negative delta scrolls down.', inputSchema: z.object({ x: z.number().int(), y: z.number().int(), delta: z.number().int().min(-20).max(20) }), annotations: { destructiveHint: true, openWorldHint: false } }, async ({ x, y, delta }) => { try { return textResult(await desktopAction('Scroll', { x, y, delta })); } catch (e) { return errorResult(e); } });

server.registerTool('desktop_type_text', { description: 'Paste text into the currently focused Windows control using the clipboard. Replaces clipboard contents.', inputSchema: z.object({ text: z.string().max(10000) }), annotations: { destructiveHint: true, openWorldHint: false } }, async ({ text }) => { try { return textResult(await desktopAction('TypeText', { text })); } catch (e) { return errorResult(e); } });

server.registerTool('desktop_keypress', { description: 'Send a Windows SendKeys sequence to the focused application, e.g. {ENTER}, ^l, or %({TAB}).', inputSchema: z.object({ keys: z.string().min(1).max(100) }), annotations: { destructiveHint: true, openWorldHint: false } }, async ({ keys }) => { try { return textResult(await desktopAction('KeyPress', { key: keys })); } catch (e) { return errorResult(e); } });

server.registerTool('browser_status', { description: 'Check whether the existing Meta AI dedicated Chrome CDP profile is running. Does not launch Chrome or attach to another profile.', inputSchema: z.object({}), annotations: { readOnlyHint: true, openWorldHint: false } }, async () => { try { const req = createRequire(path.join(META_ROOT, 'package.json')); const { findCdpEndpoint } = req(path.join(META_ROOT, 'scripts', 'find-cdp-endpoint.js')); const endpoint = await findCdpEndpoint(); return textResult({ connected: true, endpoint, profile: path.join(process.env.LOCALAPPDATA || '', 'MetaAI-CDP-Profile') }); } catch (e) { return textResult({ connected: false, reason: e.message }); } });

server.registerTool('browser_tabs', { description: 'List tabs in the existing Meta AI dedicated Chrome CDP profile only.', inputSchema: z.object({}), annotations: { readOnlyHint: true, openWorldHint: false } }, async () => { let browser; try { const req = createRequire(path.join(META_ROOT, 'package.json')); const { chromium } = req('playwright'); const { findCdpEndpoint } = req(path.join(META_ROOT, 'scripts', 'find-cdp-endpoint.js')); browser = await chromium.connectOverCDP(await findCdpEndpoint()); const tabs = browser.contexts().flatMap((c, ci) => c.pages().map((p, pi) => ({ context: ci, tab: pi, url: p.url(), title: '' }))); for (const item of tabs) { try { item.title = await browser.contexts()[item.context].pages()[item.tab].title(); } catch { } } return textResult(tabs); } catch (e) { return errorResult(e); } finally { if (browser) await browser.close().catch(() => { }); } });

server.registerTool('browser_click', { description: 'Click a CSS selector in the existing dedicated Meta AI Chrome profile.', inputSchema: z.object({ selector: z.string().min(1).max(1000), tab: z.number().int().min(0).default(0) }), annotations: { destructiveHint: true, openWorldHint: true } }, async ({ selector, tab }) => { let browser; try { const req = createRequire(path.join(META_ROOT, 'package.json')); const { chromium } = req('playwright'); const { findCdpEndpoint } = req(path.join(META_ROOT, 'scripts', 'find-cdp-endpoint.js')); browser = await chromium.connectOverCDP(await findCdpEndpoint()); const pages = browser.contexts().flatMap(c => c.pages()); if (!pages[tab]) throw new Error(`Tab ${tab} not found.`); await pages[tab].locator(selector).click({ timeout: 10000 }); return textResult({ clicked: selector, url: pages[tab].url() }); } catch (e) { return errorResult(e); } finally { if (browser) await browser.close().catch(() => { }); } });

server.registerTool('browser_fill', { description: 'Fill a CSS selector in the existing dedicated Meta AI Chrome profile.', inputSchema: z.object({ selector: z.string().min(1).max(1000), text: z.string().max(10000), tab: z.number().int().min(0).default(0) }), annotations: { destructiveHint: true, openWorldHint: true } }, async ({ selector, text, tab }) => { let browser; try { const req = createRequire(path.join(META_ROOT, 'package.json')); const { chromium } = req('playwright'); const { findCdpEndpoint } = req(path.join(META_ROOT, 'scripts', 'find-cdp-endpoint.js')); browser = await chromium.connectOverCDP(await findCdpEndpoint()); const pages = browser.contexts().flatMap(c => c.pages()); if (!pages[tab]) throw new Error(`Tab ${tab} not found.`); await pages[tab].locator(selector).fill(text, { timeout: 10000 }); return textResult({ filled: selector, url: pages[tab].url() }); } catch (e) { return errorResult(e); } finally { if (browser) await browser.close().catch(() => { }); } });

server.registerTool('browser_screenshot', { description: 'Capture the current tab in the existing dedicated Meta AI Chrome profile.', inputSchema: z.object({ tab: z.number().int().min(0).default(0) }), annotations: { readOnlyHint: true, openWorldHint: false } }, async ({ tab }) => { let browser; try { const req = createRequire(path.join(META_ROOT, 'package.json')); const { chromium } = req('playwright'); const { findCdpEndpoint } = req(path.join(META_ROOT, 'scripts', 'find-cdp-endpoint.js')); browser = await chromium.connectOverCDP(await findCdpEndpoint()); const pages = browser.contexts().flatMap(c => c.pages()); if (!pages[tab]) throw new Error(`Tab ${tab} not found.`); const image = await pages[tab].screenshot({ type: 'png' }); return { content: [{ type: 'image', data: image.toString('base64'), mimeType: 'image/png' }] }; } catch (e) { return errorResult(e); } finally { if (browser) await browser.close().catch(() => { }); } });

server.registerTool('browser_navigate', { description: 'Navigate a tab in the existing dedicated Meta AI Chrome profile to an HTTP or HTTPS URL.', inputSchema: z.object({ url: z.string().url(), tab: z.number().int().min(0).default(0) }), annotations: { destructiveHint: true, openWorldHint: true } }, async ({ url, tab }) => { let browser; try { if (!/^https?:/i.test(url)) throw new Error('Only http and https URLs are allowed.'); const req = createRequire(path.join(META_ROOT, 'package.json')); const { chromium } = req('playwright'); const { findCdpEndpoint } = req(path.join(META_ROOT, 'scripts', 'find-cdp-endpoint.js')); browser = await chromium.connectOverCDP(await findCdpEndpoint()); const pages = browser.contexts().flatMap(c => c.pages()); if (!pages[tab]) throw new Error(`Tab ${tab} not found.`); await pages[tab].goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }); return textResult({ url: pages[tab].url(), title: await pages[tab].title() }); } catch (e) { return errorResult(e); } finally { if (browser) await browser.close().catch(() => { }); } });

await registerUpstreamTools(server);
serveStdio(() => server);
