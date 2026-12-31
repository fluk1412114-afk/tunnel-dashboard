import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { issueHarnessEvidence, verifyHarnessCredential, auditLog } from './safety-gate.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_BODY_BYTES = 4 * 1024 * 1024;

async function readRequestBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Request body too large.'), { statusCode: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function isAuthorized(request, token) {
  const header = String(request.headers.authorization || '');
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return false;
  const supplied = Buffer.from(match[1], 'utf8');
  const expected = Buffer.from(token, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function loadToken(dataRoot) {
  const configured = process.env.TUNNEL_DASHBOARD_CLAUDE_TOKEN?.trim();
  if (configured) return configured;

  await fs.mkdir(dataRoot, { recursive: true });
  const tokenPath = path.join(dataRoot, 'claude-connector-token.txt');
  try {
    const handle = await fs.open(tokenPath, 'wx', 0o600);
    const token = randomBytes(32).toString('hex');
    try { await handle.writeFile(token, 'utf8'); }
    finally { await handle.close(); }
    return token;
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    const token = (await fs.readFile(tokenPath, 'utf8')).trim();
    if (token.length < 32) throw new Error('Claude Connector token file is invalid. Remove it and restart Bridge to generate a new token.');
    return token;
  }
}

export async function startClaudeHttpGateway({ toolDefinitions, dataRoot, getScreenStream = () => null }) {
  if (process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP === '0' || (process.env.TUNNEL_DASHBOARD_INSTANCE_ID && process.env.TUNNEL_DASHBOARD_INSTANCE_ID !== 'legacy')) return async () => {};

  const host = process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP_HOST || '127.0.0.1';
  const port = Number(process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP_PORT || 38472);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid Claude MCP HTTP port.');

  const token = await loadToken(dataRoot);
  const sessions = new Map();

  async function createSession() {
    const mcpServer = new McpServer({ name: 'remote-claude', version: '1.0.0' });
    for (const [name, config, handler] of toolDefinitions) {
      mcpServer.registerTool(name, config, handler);
    }

    let sessionEntry;
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: sessionId => {
        sessionEntry = { server: mcpServer, transport, lastSeenAt: Date.now() };
        sessions.set(sessionId, sessionEntry);
      },
      onsessionclosed: async sessionId => {
        const entry = sessions.get(sessionId);
        sessions.delete(sessionId);
        if (entry) await entry.server.close().catch(() => {});
      }
    });
    await mcpServer.connect(transport);
    return { transport, get entry() { return sessionEntry; } };
  }

  const httpServer = createServer(async (request, response) => {
    try {
      const url = new URL(request.url || '/', `http://${request.headers.host || '127.0.0.1'}`);
      if (url.pathname === '/health' && request.method === 'GET') {
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end(JSON.stringify({ status: 'ok', service: 'remote-mcp-bridge', transport: 'streamable-http' }));
        return;
      }
      if (['/vision/status', '/vision/stream', '/vision/latest'].includes(url.pathname)) {
        if (!isAuthorized(request, token)) {
          response.writeHead(401, { 'www-authenticate': 'Bearer', 'cache-control': 'no-store' });
          response.end('Unauthorized');
          return;
        }
        if (request.method !== 'GET') {
          response.writeHead(405, { allow: 'GET', 'cache-control': 'no-store' });
          response.end('Method not allowed');
          return;
        }
        const screen = getScreenStream();
        const snapshot = screen?.snapshot?.() || { active: false, available: false };
        if (url.pathname === '/vision/status') {
          response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          response.end(JSON.stringify({ available: Boolean(screen), ...snapshot, transport: 'authenticated-http-mjpeg' }));
          return;
        }
        if (!screen?.baseUrl || !screen?.token || !snapshot.active) {
          response.writeHead(409, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          response.end(JSON.stringify({ status: 'inactive', message: 'Start Computer Use and computer_stream_start before opening Remote Vision.' }));
          return;
        }
        const upstreamPath = url.pathname === '/vision/stream' ? '/screen/stream' : '/screen/latest';
        const controller = new AbortController();
        const abortUpstream = () => controller.abort();
        response.once('close', abortUpstream);
        response.once('finish', () => response.removeListener('close', abortUpstream));
        try {
          const upstream = await fetch(screen.baseUrl + upstreamPath, {
            headers: { authorization: `Bearer ${screen.token}` },
            signal: controller.signal
          });
          if (!upstream.ok) {
            const message = await upstream.text();
            response.writeHead(upstream.status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
            response.end(message.slice(0, 500));
            return;
          }
          const headers = { 'cache-control': 'no-store' };
          for (const name of ['content-type', 'content-length', 'x-frame-at', 'x-frame-sequence']) {
            const value = upstream.headers.get(name);
            if (value) headers[name] = value;
          }
          response.writeHead(upstream.status, headers);
          if (!upstream.body) response.end();
          else {
            const body = Readable.fromWeb(upstream.body);
            body.once('error', error => { if (!response.destroyed) response.destroy(error); });
            body.pipe(response);
          }
        } catch (error) {
          response.removeListener('close', abortUpstream);
          if (!response.headersSent) {
            response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
            response.end('Remote Vision upstream is unavailable.');
          } else if (!response.destroyed) response.destroy(error);
          if (error?.name !== 'AbortError') process.stderr.write('[remote] Vision proxy failed: ' + String(error?.message || error) + '\\n');
        }
        return;
      }
      // Phase 3: Trusted Harness approval evidence issuance (feature-gated).
      if (url.pathname === '/approval/issue' && request.method === 'POST') {
        if (!isAuthorized(request, token)) {
          response.writeHead(401, { 'www-authenticate': 'Bearer', 'cache-control': 'no-store' });
          response.end('Unauthorized');
          return;
        }
        if (process.env.TUNNEL_DASHBOARD_TRUSTED_HARNESS !== '1') {
          response.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          response.end(JSON.stringify({ error: 'trusted_harness_disabled' }));
          return;
        }
        const mcpSessionId = request.headers['mcp-session-id'];
        if (typeof mcpSessionId !== 'string' || !sessions.has(mcpSessionId)) {
          response.writeHead(409, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          response.end(JSON.stringify({ error: 'active_mcp_session_required' }));
          return;
        }
        let body;
        try { body = JSON.parse((await readRequestBody(request)).toString('utf8') || '{}'); }
        catch { response.writeHead(400, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify({ error: 'invalid_json' })); return; }
        const harnessId = String(body?.harnessId || '').trim();
        const credential = String(body?.credential || '');
        if (!harnessId || !credential || !verifyHarnessCredential(harnessId, credential)) {
          void auditLog('gate_block', { tool: null, riskLevel: 'HIGH', reason: 'invalid_harness_credential', approvalSource: 'harness', harnessId });
          response.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          response.end(JSON.stringify({ error: 'invalid_harness_credential' }));
          return;
        }
        const action = String(body?.action || '').trim();
        if (!action) {
          response.writeHead(400, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          response.end(JSON.stringify({ error: 'action_required' }));
          return;
        }
        const params = body?.params && typeof body.params === 'object' ? body.params : {};
        const target = body?.target ?? null;
        const context = body?.context ?? null;
        const riskLevel = ['HIGH', 'CRITICAL'].includes(body?.riskLevel) ? body.riskLevel : 'HIGH';
        const result = issueHarnessEvidence({ harnessId, sessionId: mcpSessionId, action, params, target, context, riskLevel });
        if (!result.ok) {
          void auditLog('gate_block', { tool: action, riskLevel, reason: result.reason, approvalSource: 'harness', harnessId, harnessSessionId: mcpSessionId });
          response.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          response.end(JSON.stringify(result));
          return;
        }
        void auditLog('approval_issued', { action, riskLevel, approvalSource: 'harness:' + harnessId, harnessId, harnessSessionId: result.sessionId, evidenceId: result.evidenceId, target });
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end(JSON.stringify(result));
        return;
      }

      if (url.pathname !== '/mcp') {
        response.writeHead(404);
        response.end('Not found');
        return;
      }
      if (!isAuthorized(request, token)) {
        response.writeHead(401, { 'www-authenticate': 'Bearer', 'cache-control': 'no-store' });
        response.end('Unauthorized');
        return;
      }

      const body = ['GET', 'HEAD'].includes(request.method || 'GET') ? undefined : await readRequestBody(request);
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (Array.isArray(value)) for (const item of value) headers.append(key, item);
        else if (value !== undefined) headers.set(key, String(value));
      }
      const webRequest = new Request(url, {
        method: request.method,
        headers,
        ...(body?.length ? { body } : {})
      });

      const sessionId = request.headers['mcp-session-id'];
      let transport;
      let sessionEntry;
      if (typeof sessionId === 'string') {
        sessionEntry = sessions.get(sessionId);
        if (!sessionEntry) {
          response.writeHead(404, { 'cache-control': 'no-store' });
          response.end('Unknown MCP session');
          return;
        }
        sessionEntry.lastSeenAt = Date.now();
        transport = sessionEntry.transport;
      } else {
        let isInitialize = false;
        if (body?.length) {
          try { isInitialize = JSON.parse(body.toString('utf8'))?.method === 'initialize'; } catch {}
        }
        if (request.method !== 'POST' || !isInitialize) {
          response.writeHead(400, { 'cache-control': 'no-store' });
          response.end('A new MCP session must start with an initialize request.');
          return;
        }
        const created = await createSession();
        transport = created.transport;
      }

      const mcpResponse = await transport.handleRequest(webRequest);
      response.writeHead(mcpResponse.status, Object.fromEntries(mcpResponse.headers.entries()));
      if (!mcpResponse.body) {
        response.end();
        return;
      }
      Readable.fromWeb(mcpResponse.body).pipe(response);
    } catch (error) {
      if (!response.headersSent) {
        response.writeHead(error?.statusCode || 500, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        response.end(error?.statusCode === 413 ? 'Request body too large.' : 'MCP request failed.');
      } else {
        response.destroy(error);
      }
      process.stderr.write('[remote] Claude MCP HTTP error: ' + String(error?.message || error) + '\\n');
    }
  });

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, () => {
      httpServer.removeListener('error', reject);
      resolve();
    });
  });

  process.stderr.write(`[remote] Claude MCP HTTP ready at http://${host}:${port}/mcp (Bearer authentication enabled).\\n`);

  return async () => {
    const entries = [...sessions.values()];
    sessions.clear();
    await Promise.all(entries.map(entry => entry.server.close().catch(() => {})));
    await new Promise(resolve => {
      let settled = false;
      const finish = () => { if (!settled) { settled = true; clearTimeout(timer); resolve(); } };
      const timer = setTimeout(finish, 2000);
      timer.unref?.();
      httpServer.close(finish);
      try { httpServer.closeAllConnections(); } catch {}
    });
  };
}
