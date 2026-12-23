import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_DRIVE_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/drive'];
export const GOOGLE_OAUTH_CALLBACK_PATH = '/oauth/google/callback';
export const DEFAULT_GOOGLE_OAUTH_PORT = 38474;

const FLOW_TTL_MS = 5 * 60 * 1000;
const REFRESH_SKEW_MS = 60 * 1000;
const CREDENTIAL_PREFIX = 'TDGD1:';

export function resolveGoogleDriveDir() {
  const configured = String(process.env.TUNNEL_DASHBOARD_GOOGLE_DIR || '').trim();
  if (configured) return path.resolve(configured);
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(local, 'TunnelDashboard', 'google-drive');
}

export function googleOAuthRedirectUri(port = process.env.TUNNEL_DASHBOARD_GOOGLE_OAUTH_PORT || DEFAULT_GOOGLE_OAUTH_PORT) {
  return `http://127.0.0.1:${Number(port)}${GOOGLE_OAUTH_CALLBACK_PATH}`;
}

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function callbackPage(title, message, ok) {
  const color = ok ? '#16834a' : '#b42318';
  return '<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escapeHtml(title) + '</title></head>' +
    '<body style="font-family:Segoe UI,Arial,sans-serif;background:#0f1420;color:#e6edf7;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0">' +
    '<main style="max-width:520px;padding:28px;border:1px solid #2a3448;border-radius:14px;background:#151c2b;text-align:center">' +
    '<h1 style="margin:0 0 10px;font-size:20px;color:' + color + '">' + escapeHtml(title) + '</h1>' +
    '<p style="margin:0;line-height:1.6;color:#c7d2e3">' + escapeHtml(message) + '</p></main></body></html>';
}

function powershellStdin(script, input) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { out += chunk; if (out.length > 4 * 1024 * 1024) child.kill(); });
    child.stderr.on('data', chunk => { err = (err + chunk).slice(-2000); });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(out.trim()) : reject(new Error('Windows DPAPI operation failed: ' + (err.trim() || ('exit ' + code)))));
    child.stdin.end(String(input ?? ''), 'utf8');
  });
}

const DPAPI_ENCRYPT_SCRIPT = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$v=[Console]::In.ReadToEnd();$b=[Text.Encoding]::UTF8.GetBytes($v);$p=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::Out.Write('" + CREDENTIAL_PREFIX + "'+[Convert]::ToBase64String($p))";
const DPAPI_DECRYPT_SCRIPT = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$v=[Console]::In.ReadToEnd().Trim();if(-not $v.StartsWith('" + CREDENTIAL_PREFIX + "')){throw 'Unsupported credential format'};$b=[Convert]::FromBase64String($v.Substring(" + CREDENTIAL_PREFIX.length + "));$p=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::Out.Write([Text.Encoding]::UTF8.GetString($p))";

export const dpapiCodec = {
  async encrypt(text) {
    const out = await powershellStdin(DPAPI_ENCRYPT_SCRIPT, text);
    if (!out.startsWith(CREDENTIAL_PREFIX)) throw new Error('Windows DPAPI did not return an encrypted value.');
    return out;
  },
  async decrypt(value) {
    const text = String(value || '').trim();
    if (!text.startsWith(CREDENTIAL_PREFIX)) throw new Error('Stored Google credential has an unsupported format.');
    return await powershellStdin(DPAPI_DECRYPT_SCRIPT, text);
  }
};

export function openExternalUrl(url) {
  return new Promise(resolve => {
    try {
      if (process.platform === 'win32') {
        const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'Start-Process ' + JSON.stringify(String(url))], { windowsHide: true, stdio: 'ignore', detached: true });
        child.on('error', () => resolve(false));
        child.unref();
        resolve(true);
        return;
      }
      const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
      const child = spawn(command, [String(url)], { stdio: 'ignore', detached: true });
      child.on('error', () => resolve(false));
      child.unref();
      resolve(true);
    } catch {
      resolve(false);
    }
  });
}

async function readJsonFile(file) {
  try {
    const raw = await readFile(file, 'utf8');
    return JSON.parse(raw);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function writeFileAtomic(file, content, mode) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = file + '.tmp-' + process.pid;
  await writeFile(temporary, content, { encoding: 'utf8', mode: mode ?? 0o600 });
  await fs.promises.rename(temporary, file);
}

function safeErrorText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 300);
}

export function createGoogleDriveAuth({
  dataDir = resolveGoogleDriveDir(),
  fetchImpl = (...args) => globalThis.fetch(...args),
  openBrowser = openExternalUrl,
  codec = dpapiCodec,
  callbackPort,
  authUrl = GOOGLE_AUTH_URL,
  tokenUrl = GOOGLE_TOKEN_URL,
  userinfoUrl = GOOGLE_USERINFO_URL,
  revokeUrl = GOOGLE_REVOKE_URL,
  scopes = GOOGLE_DRIVE_SCOPES,
  flowTtlMs = FLOW_TTL_MS
} = {}) {
  const clientFile = path.join(dataDir, 'client.json');
  const secretFile = path.join(dataDir, 'client-secret.dpapi');
  const tokenFile = path.join(dataDir, 'token.dpapi');
  let pending = null;
  let lastError = '';

  function resolveRequestedPort() {
    return callbackPort ?? Number(process.env.TUNNEL_DASHBOARD_GOOGLE_OAUTH_PORT || DEFAULT_GOOGLE_OAUTH_PORT);
  }

  async function getClientConfig() {
    const envId = String(process.env.TUNNEL_DASHBOARD_GOOGLE_CLIENT_ID || '').trim();
    const envSecret = String(process.env.TUNNEL_DASHBOARD_GOOGLE_CLIENT_SECRET || '').trim();
    if (envId && envSecret) return { clientId: envId, clientSecret: envSecret, source: 'env' };
    let stored = null;
    try { stored = await readJsonFile(clientFile); } catch { stored = null; }
    let secret = '';
    try {
      const encrypted = await readFile(secretFile, 'utf8');
      secret = String(await codec.decrypt(encrypted)).trim();
    } catch { secret = ''; }
    const clientId = String(stored?.clientId || envId || '').trim();
    const clientSecret = String(secret || envSecret || '').trim();
    return { clientId, clientSecret, source: clientId && clientSecret ? 'stored' : 'none' };
  }

  async function getConfig() {
    const cfg = await getClientConfig();
    const port = pending?.port || resolveRequestedPort();
    return {
      configured: Boolean(cfg.clientId && cfg.clientSecret),
      clientId: cfg.clientId,
      hasClientSecret: Boolean(cfg.clientSecret),
      source: cfg.source,
      redirectUri: googleOAuthRedirectUri(port),
      scopes
    };
  }

  async function setClientConfig({ clientId, clientSecret } = {}) {
    const id = String(clientId || '').trim();
    const secret = String(clientSecret || '').trim();
    if (!/^[A-Za-z0-9._-]{10,300}$/.test(id)) throw new Error('Client ID ไม่ถูกต้อง (คาดว่าเป็นรหัส OAuth Client จาก Google Cloud)');
    if (secret.length < 8 || secret.length > 500 || /\s/.test(secret)) throw new Error('Client Secret ไม่ถูกต้อง');
    await writeFileAtomic(clientFile, JSON.stringify({ clientId: id, updatedAt: new Date().toISOString() }, null, 2), 0o600);
    await writeFileAtomic(secretFile, await codec.encrypt(secret), 0o600);
    lastError = '';
    return getConfig();
  }

  async function readToken() {
    try {
      const encrypted = await readFile(tokenFile, 'utf8');
      const decrypted = await codec.decrypt(encrypted);
      return JSON.parse(decrypted);
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw new Error('Stored Google Drive credential is unreadable. Disconnect and reconnect Google Drive.');
    }
  }

  async function writeToken(token) {
    await writeFileAtomic(tokenFile, await codec.encrypt(JSON.stringify(token)), 0o600);
  }

  async function getStatus() {
    let cfg = { configured: false, clientId: '', clientSecret: '', source: 'none' };
    try { cfg = await getClientConfig(); } catch {}
    let token = null;
    let readError = '';
    try { token = await readToken(); } catch (error) { readError = error.message; }
    const connected = Boolean(token?.accessToken || token?.refreshToken);
    return {
      connected,
      clientConfigured: Boolean(cfg.clientId && cfg.clientSecret),
      clientId: cfg.clientId || '',
      hasClientSecret: Boolean(cfg.clientSecret),
      configurationSource: cfg.source,
      redirectUri: googleOAuthRedirectUri(pending?.port || resolveRequestedPort()),
      scopes: token?.scope ? String(token.scope).split(/\s+/).filter(Boolean) : scopes,
      account: token?.account ? { email: token.account.email || '', name: token.account.name || '', sub: token.account.sub || '' } : null,
      connectedAt: token?.connectedAt || null,
      tokenExpiresAt: token?.expiresAt ? new Date(token.expiresAt).toISOString() : null,
      tokenExpired: Boolean(token?.expiresAt && token.expiresAt <= Date.now()),
      hasRefreshToken: Boolean(token?.refreshToken),
      authorizationPending: Boolean(pending),
      error: readError || lastError || ''
    };
  }

  async function fetchJson(response, what) {
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
    if (!response.ok) {
      const reason = safeErrorText(data.error_description || data.error || ('HTTP ' + response.status));
      throw new Error(what + ' failed: ' + reason);
    }
    return data;
  }

  async function fetchUserInfo(accessToken) {
    const response = await fetchImpl(userinfoUrl, { headers: { authorization: 'Bearer ' + accessToken, accept: 'application/json' } });
    if (response.status === 401) return { unauthorized: true };
    const data = await fetchJson(response, 'Google account lookup');
    return { account: { email: String(data.email || ''), name: String(data.name || ''), sub: String(data.sub || '') } };
  }

  async function exchangeCode({ code, verifier, redirectUri, cfg }) {
    const body = new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier
    });
    const response = await fetchImpl(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: body.toString() });
    return await fetchJson(response, 'Google token exchange');
  }

  function finishFlow() {
    if (!pending) return null;
    const active = pending;
    pending = null;
    clearTimeout(active.timer);
    setImmediate(() => {
      try { active.server.close(); } catch {}
      try { active.server.closeAllConnections?.(); } catch {}
    });
    return active;
  }

  async function beginConnect({ openBrowser: shouldOpen = true } = {}) {
    const cfg = await getClientConfig();
    if (!cfg.clientId || !cfg.clientSecret) {
      throw new Error('Google OAuth Client is not configured. Save the Client ID and Client Secret in the Dashboard Google Drive Connector settings.');
    }
    if (pending) {
      const status = await getStatus();
      return { ...status, authUrl: pending.authUrl, redirectUri: pending.redirectUri };
    }
    lastError = '';
    const verifier = base64url(randomBytes(48));
    const challenge = base64url(createHash('sha256').update(verifier).digest());
    const state = base64url(randomBytes(24));
    const server = createServer(async (req, res) => {
      try {
        const requestUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (requestUrl.pathname !== GOOGLE_OAUTH_CALLBACK_PATH) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }
        const active = pending;
        if (!active) {
          res.writeHead(410, { 'content-type': 'text/html; charset=utf-8' });
          res.end(callbackPage('คำขอหมดอายุ', 'กรุณากด Connect Google Drive อีกครั้งจาก Dashboard', false));
          return;
        }
        if (active.handling) return;
        const receivedState = requestUrl.searchParams.get('state') || '';
        const expectedState = Buffer.from(active.state, 'utf8');
        const actualState = Buffer.from(receivedState, 'utf8');
        if (expectedState.length !== actualState.length || !timingSafeEqual(expectedState, actualState)) {
          res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
          res.end(callbackPage('คำขอไม่ถูกต้อง', 'OAuth state ไม่ตรงกัน กรุณาลองใหม่', false));
          return;
        }
        active.handling = true;
        const oauthError = requestUrl.searchParams.get('error');
        if (oauthError) {
          lastError = 'Google authorization was not granted: ' + safeErrorText(oauthError);
          finishFlow();
          res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
          res.end(callbackPage('ไม่ได้เชื่อมต่อ Google Drive', 'ผู้ใช้ไม่ได้อนุญาตสิทธิ์ หรือ Google ปฏิเสธคำขอ: ' + oauthError, false));
          return;
        }
        const code = requestUrl.searchParams.get('code') || '';
        if (!code) {
          lastError = 'Google authorization callback did not include a code.';
          finishFlow();
          res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
          res.end(callbackPage('คำขอไม่ถูกต้อง', 'Google ไม่ได้ส่งรหัสอนุญาตกลับมา กรุณาลองใหม่', false));
          return;
        }
        try {
          const tokenResponse = await exchangeCode({ code, verifier: active.verifier, redirectUri: active.redirectUri, cfg: active.cfg });
          if (!tokenResponse.access_token) throw new Error('Google token exchange failed: no access token returned');
          let account = null;
          try {
            const user = await fetchUserInfo(tokenResponse.access_token);
            account = user.account || null;
          } catch { account = null; }
          const previous = await readToken().catch(() => null);
          const now = Date.now();
          const token = {
            accessToken: String(tokenResponse.access_token),
            refreshToken: String(tokenResponse.refresh_token || previous?.refreshToken || ''),
            expiresAt: now + (Number(tokenResponse.expires_in) || 3600) * 1000,
            scope: String(tokenResponse.scope || scopes.join(' ')),
            tokenType: String(tokenResponse.token_type || 'Bearer'),
            account,
            connectedAt: previous?.connectedAt || new Date(now).toISOString(),
            refreshedAt: null
          };
          await writeToken(token);
          finishFlow();
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(callbackPage('เชื่อมต่อ Google Drive สำเร็จ', 'ปิดแท็บนี้ได้ แล้วกลับไปที่ Tunnel Dashboard', true));
        } catch (error) {
          lastError = safeErrorText(error?.message || error);
          finishFlow();
          res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' });
          res.end(callbackPage('เชื่อมต่อ Google Drive ไม่สำเร็จ', lastError, false));
        }
      } catch (error) {
        lastError = safeErrorText(error?.message || error);
        try { res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); res.end('OAuth callback error'); } catch {}
        finishFlow();
      }
    });
    const requestedPort = resolveRequestedPort();
    await new Promise((resolve, reject) => {
      server.once('error', error => {
        if (error.code === 'EADDRINUSE') reject(new Error('OAuth callback port ' + requestedPort + ' is already in use. Set TUNNEL_DASHBOARD_GOOGLE_OAUTH_PORT to a free port.'));
        else reject(new Error('OAuth callback server failed: ' + (error.message || error.code)));
      });
      server.listen(requestedPort, '127.0.0.1', () => resolve());
    });
    const port = server.address().port;
    const redirectUri = googleOAuthRedirectUri(port);
    const params = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: scopes.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256'
    });
    const url = authUrl + '?' + params.toString();
    pending = { state, verifier, redirectUri, authUrl: url, port, cfg, server, handling: false, startedAt: Date.now(), timer: null };
    pending.timer = setTimeout(() => {
      if (pending?.state === state) {
        lastError = 'Google authorization timed out. Start Connect again.';
        finishFlow();
      }
    }, flowTtlMs);
    pending.timer.unref?.();
    if (shouldOpen) void Promise.resolve(openBrowser(url)).catch(() => {});
    return { ...(await getStatus()), authUrl: url, redirectUri };
  }

  async function refreshAccessToken(tokenOverride) {
    const cfg = await getClientConfig();
    if (!cfg.clientId || !cfg.clientSecret) throw new Error('Google OAuth Client is not configured. Reconnect Google Drive from the Dashboard.');
    const token = tokenOverride || await readToken();
    if (!token?.refreshToken) throw new Error('Google authorization expired and no refresh token is stored. Reconnect Google Drive.');
    const body = new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: token.refreshToken,
      grant_type: 'refresh_token'
    });
    const response = await fetchImpl(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: body.toString() });
    let data = {};
    const text = await response.text();
    try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
    if (!response.ok) {
      if (data.error === 'invalid_grant' || data.error === 'unauthorized_client' || response.status === 400) {
        lastError = 'Google authorization expired or was revoked. Reconnect Google Drive.';
        throw new Error(lastError);
      }
      throw new Error('Google token refresh failed: ' + safeErrorText(data.error_description || data.error || ('HTTP ' + response.status)));
    }
    if (!data.access_token) throw new Error('Google token refresh failed: no access token returned');
    const now = Date.now();
    const updated = {
      ...token,
      accessToken: String(data.access_token),
      refreshToken: String(data.refresh_token || token.refreshToken),
      expiresAt: now + (Number(data.expires_in) || 3600) * 1000,
      scope: String(data.scope || token.scope || scopes.join(' ')),
      tokenType: String(data.token_type || token.tokenType || 'Bearer'),
      refreshedAt: new Date(now).toISOString()
    };
    await writeToken(updated);
    lastError = '';
    return updated;
  }

  async function getAccessToken({ forceRefresh = false } = {}) {
    const token = await readToken();
    if (!token?.accessToken && !token?.refreshToken) throw new Error('Google Drive is not connected. Call google_drive_connect first.');
    if (forceRefresh || !token.accessToken || (token.expiresAt && token.expiresAt - REFRESH_SKEW_MS <= Date.now())) {
      return await refreshAccessToken(token);
    }
    return token;
  }

  async function getAccountInfo() {
    let token = await getAccessToken();
    let result = await fetchUserInfo(token.accessToken);
    if (result.unauthorized) {
      token = await getAccessToken({ forceRefresh: true });
      result = await fetchUserInfo(token.accessToken);
      if (result.unauthorized) throw new Error('Google rejected the stored token. Reconnect Google Drive.');
    }
    if (result.account) {
      token.account = result.account;
      await writeToken(token);
    }
    const status = await getStatus();
    return {
      status: 'success',
      account: token.account || null,
      scopes: status.scopes,
      connectedAt: status.connectedAt,
      tokenExpiresAt: status.tokenExpiresAt
    };
  }

  async function disconnect({ revoke = true } = {}) {
    finishFlow();
    let token = null;
    try { token = await readToken(); } catch {}
    if (revoke && token) {
      const target = token.refreshToken || token.accessToken;
      if (target) {
        try {
          await fetchImpl(revokeUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: target }).toString() });
        } catch {}
      }
    }
    try { await rm(tokenFile, { force: true }); } catch {}
    lastError = '';
    return await getStatus();
  }

  function shutdown() {
    finishFlow();
  }

  return { dataDir, getConfig, setClientConfig, getStatus, beginConnect, getAccessToken, refreshAccessToken, getAccountInfo, disconnect, shutdown };
}
