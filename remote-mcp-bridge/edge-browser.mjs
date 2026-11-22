import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as z from 'zod/v4';

const HOST = '127.0.0.1';
const PORT = Number(process.env.TUNNEL_DASHBOARD_EDGE_PORT || 38471);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('Invalid Edge browser listener port.');
const MAX_BODY = 8 * 1024 * 1024;
let token;
let lastSeenAt = 0;
let nextId = 1;
const queue = [];
const pending = new Map();
const pollWaiters = [];

function json(res, status, value, origin = '') {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...(origin ? { 'access-control-allow-origin': origin, 'vary': 'Origin' } : {})
  });
  res.end(JSON.stringify(value));
}
function isLoopback(req) {
  return req.socket.remoteAddress === '127.0.0.1' || req.socket.remoteAddress === '::ffff:127.0.0.1' || req.socket.remoteAddress === '::1';
}
function authorized(req, url) {
  const origin = req.headers.origin || '';
  const supplied = Buffer.from(url.searchParams.get('token') || req.headers['x-td-token'] || '');
  const expected = Buffer.from(token);
  return isLoopback(req) && /^chrome-extension:\/\/[a-p]{32}$/.test(origin) && supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('Request body too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}
function request(action, args = {}, timeoutMs = 30000) {
  const id = String(nextId++);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('Edge Extension did not respond within ' + timeoutMs + ' ms. Check that it is enabled and paired.'));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    const task = { id, action, args };
    const waiter = pollWaiters.shift();
    if (waiter) { clearTimeout(waiter.timer); json(waiter.res, 200, { task }, waiter.origin); }
    else queue.push(task);
  });
}
function register(server, name, description, schema, action, annotations = { readOnlyHint: true, openWorldHint: false }) {
  server.registerTool(name, { description, inputSchema: schema, annotations }, async args => {
    try {
      const result = await request(action, args);
      if (result?.error) return { isError: true, content: [{ type: 'text', text: result.error }] };
      if (result?.image) return { content: [{ type: 'image', data: result.image, mimeType: 'image/png' }] };
      return { content: [{ type: 'text', text: JSON.stringify(result ?? {}, null, 2) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
  });
}

export async function registerEdgeBrowserTools(server, dataRoot, { listen = true } = {}) {
  await fs.mkdir(dataRoot, { recursive: true });
  const tokenFile = path.join(dataRoot, 'edge-browser-token');
  try { token = (await fs.readFile(tokenFile, 'utf8')).trim(); }
  catch {
    token = crypto.randomBytes(24).toString('hex');
    await fs.writeFile(tokenFile, token, { encoding: 'utf8', flag: 'wx' }).catch(async error => {
      if (error.code !== 'EEXIST') throw error;
      token = (await fs.readFile(tokenFile, 'utf8')).trim();
    });
  }
  if (!/^[a-f0-9]{48}$/.test(token)) throw new Error('Invalid Edge browser pairing token file.');

  const httpServer = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://' + HOST + ':' + PORT);
    const origin = req.headers.origin || '';
    if (req.method === 'OPTIONS') {
      if (!/^chrome-extension:\/\/[a-p]{32}$/.test(origin) || !isLoopback(req)) return json(res, 403, { error: 'Forbidden' });
      res.writeHead(204, { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type, x-td-token', 'access-control-max-age': '600', vary: 'Origin' });
      return res.end();
    }
    if (!authorized(req, url)) return json(res, 403, { error: 'Forbidden' });
    if (req.method === 'GET' && url.pathname === '/poll') {
      lastSeenAt = Date.now();
      const task = queue.shift();
      if (task) return json(res, 200, { task }, origin);
      const waiter = { res, origin, timer: setTimeout(() => {
        const index = pollWaiters.indexOf(waiter);
        if (index >= 0) pollWaiters.splice(index, 1);
        json(res, 200, { task: null }, origin);
      }, 20000) };
      pollWaiters.push(waiter);
      res.on('close', () => { clearTimeout(waiter.timer); const index = pollWaiters.indexOf(waiter); if (index >= 0) pollWaiters.splice(index, 1); });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/complete') {
      try {
        const body = await readBody(req);
        const item = pending.get(String(body.id));
        if (item) {
          clearTimeout(item.timer);
          pending.delete(String(body.id));
          item.resolve(body.result || {});
        }
        lastSeenAt = Date.now();
        return json(res, 200, { accepted: Boolean(item) }, origin);
      } catch (error) { return json(res, 400, { error: error.message }, origin); }
    }
    if (req.method === 'GET' && url.pathname === '/status') {
      return json(res, 200, { connected: Date.now() - lastSeenAt < 45000, lastSeenAt: lastSeenAt || null }, origin);
    }
    return json(res, 404, { error: 'Not found' }, origin);
  });
  if (listen) {
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(PORT, HOST, resolve);
  });
  }

  server.registerTool('browser_pairing_info', {
    description: 'Return the local Edge Extension pairing instructions and pairing token. Keep this token private.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => ({ content: [{ type: 'text', text: JSON.stringify({ browser: 'Microsoft Edge', extensionFolder: path.join(path.dirname(fileURLToPath(import.meta.url)), 'edge-extension'), endpoint: 'http://' + HOST + ':' + PORT, pairingToken: token, steps: ['Open edge://extensions', 'Enable Developer mode', 'Choose Load unpacked and select extensionFolder', 'Open the extension popup and paste pairingToken'] }, null, 2) }] }));

  server.registerTool('browser_status', {
    description: 'Check whether the paired Microsoft Edge extension is currently connected.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => ({ content: [{ type: 'text', text: JSON.stringify({ connected: Date.now() - lastSeenAt < 45000, lastSeenAt: lastSeenAt ? new Date(lastSeenAt).toISOString() : null, endpoint: 'http://' + HOST + ':' + PORT }, null, 2) }] }));

  register(server, 'browser_list_tabs', 'List open Microsoft Edge tabs and their IDs.', z.object({}), 'list_tabs');
  register(server, 'browser_get_page', 'Read the title, URL and visible text of an Edge tab. Defaults to the active tab.', z.object({ tabId: z.number().int().optional(), tab: z.number().int().optional(), maxChars: z.number().int().min(100).max(30000).default(12000) }), 'get_page');
  register(server, 'browser_navigate', 'Navigate an Edge tab to an HTTP or HTTPS URL. Defaults to the active tab.', z.object({ url: z.string().url(), tabId: z.number().int().optional(), tab: z.number().int().optional() }), 'navigate', { destructiveHint: true, openWorldHint: true });
  register(server, 'browser_click', 'Click an element in an Edge tab using a CSS selector. Publishing, messaging, purchasing, following, and account changes require confirmed=true after explicit user approval.', z.object({ selector: z.string().min(1).max(1000), confirmed: z.boolean().default(false), tabId: z.number().int().optional(), tab: z.number().int().optional() }), 'click', { destructiveHint: true, openWorldHint: true });
  register(server, 'browser_type', 'Enter text into an input, textarea or contenteditable element selected by CSS selector.', z.object({ selector: z.string().min(1).max(1000), text: z.string().max(10000), tabId: z.number().int().optional(), tab: z.number().int().optional() }), 'type', { destructiveHint: true, openWorldHint: true });
  register(server, 'browser_get_elements', 'Inspect interactive elements in an Edge tab (buttons, links and form fields).', z.object({ tabId: z.number().int().optional(), tab: z.number().int().optional(), maxElements: z.number().int().min(1).max(200).default(80) }), 'get_elements');
  register(server, 'browser_screenshot', 'Capture the visible area of an Edge tab as a PNG image.', z.object({ tabId: z.number().int().optional(), tab: z.number().int().optional() }), 'screenshot');
  register(server, 'browser_tabs', 'Compatibility alias: list open Microsoft Edge tabs.', z.object({}), 'list_tabs');
  register(server, 'browser_fill', 'Compatibility alias for browser_type.', z.object({ selector: z.string().min(1).max(1000), text: z.string().max(10000), tabId: z.number().int().optional(), tab: z.number().int().optional() }), 'type', { destructiveHint: true, openWorldHint: true });

  return async () => {
    for (const waiter of pollWaiters.splice(0)) { clearTimeout(waiter.timer); waiter.res.end(); }
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error('Edge Browser MCP is shutting down.')); }
    pending.clear();
    if (httpServer.listening) await new Promise(resolve => { httpServer.close(resolve); httpServer.closeAllConnections(); });
  };
}
