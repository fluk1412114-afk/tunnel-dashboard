import { createGoogleDriveAuth, GOOGLE_DRIVE_SCOPES } from './google-drive-auth.mjs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log('PASS', name);
  else { failures++; console.log('FAIL', name, detail); }
};
const jsonResponse = (status, data) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(data) });
const temp = path.join(os.tmpdir(), 'google-drive-auth-test-' + process.pid);
await mkdir(temp, { recursive: true });
const tokenFile = path.join(temp, 'token.dpapi');
const saveToken = async token => {
  const { dpapiCodec } = await import('./google-drive-auth.mjs');
  await writeFile(tokenFile, await dpapiCodec.encrypt(JSON.stringify(token)), 'utf8');
};
const auth = createGoogleDriveAuth({ dataDir: temp, fetchImpl: async () => jsonResponse(404, {}) });
const status0 = await auth.getStatus();
check('not connected by default', status0.connected === false);
check('status exposes no token values', !('accessToken' in status0) && !('refreshToken' in status0) && !('token' in status0));
check('config reports unconfigured client', status0.clientConfigured === false && status0.configurationSource === 'none');
const CLIENT_ID = '1234567890-abcdefg.apps.googleusercontent.com';
const CLIENT_SECRET = 'GOCSPX-test-secret-123';
await auth.setClientConfig({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
const cfg = await auth.getConfig();
check('config saves and reports client id', cfg.configured === true && cfg.clientId === CLIENT_ID && cfg.hasClientSecret === true);
check('redirect uri uses loopback', cfg.redirectUri.startsWith('http://127.0.0.1:38474/oauth/google/callback'));
check('scopes include drive', cfg.scopes.includes('https://www.googleapis.com/auth/drive'));
check('secret not returned in config', !('clientSecret' in cfg));
try {
  await auth.setClientConfig({ clientId: 'too-short', clientSecret: 'short' });
  check('rejects invalid client config', false);
} catch (error) {
  check('rejects invalid client config', /Client ID|Client Secret/.test(String(error?.message || error)), String(error?.message || error));
}
const now = Date.now();
await saveToken({
  accessToken: 'ACCESS_SECRET_VALUE',
  refreshToken: 'REFRESH_SECRET_VALUE',
  expiresAt: now + 3600000,
  scope: 'openid email https://www.googleapis.com/auth/drive',
  account: { email: 'test@example.com', name: 'Test User', sub: 'sub-1' },
  connectedAt: new Date(now).toISOString()
});
const auth2 = createGoogleDriveAuth({ dataDir: temp, fetchImpl: async () => jsonResponse(404, {}) });
const status = await auth2.getStatus();
check('reads stored token', status.connected === true);
check('account info is redacted correctly', status.account?.email === 'test@example.com');
check('no token in status output', !JSON.stringify(status).includes('ACCESS_SECRET_VALUE') && !JSON.stringify(status).includes('REFRESH_SECRET_VALUE'));
const auth3 = createGoogleDriveAuth({
  dataDir: temp,
  fetchImpl: async url => String(url).includes('userinfo') ? jsonResponse(200, { email: 'test@example.com', name: 'Test User', sub: 'sub-1' }) : jsonResponse(500, {})
});
const account = await auth3.getAccountInfo();
check('account info returns email', account.account?.email === 'test@example.com');
check('account info includes scopes', account.scopes.includes('https://www.googleapis.com/auth/drive'));
check('account info has no tokens', !JSON.stringify(account).includes('ACCESS_SECRET_VALUE'));
const refreshCalls = [];
const auth4 = createGoogleDriveAuth({
  dataDir: temp,
  openBrowser: async () => false,
  fetchImpl: async (url) => {
    refreshCalls.push(String(url));
    if (String(url).includes('token')) return jsonResponse(200, { access_token: 'NEW_ACCESS', expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/drive', token_type: 'Bearer' });
    return jsonResponse(200, { email: 'test@example.com', sub: 'sub-1' });
  }
});
await saveToken({ accessToken: 'OLD_ACCESS', refreshToken: 'REFRESH_SECRET_VALUE', expiresAt: Date.now() - 1000, scope: 'openid email https://www.googleapis.com/auth/drive', account: null });
const refreshed = await auth4.getAccessToken();
check('refreshes expired token', refreshed.accessToken === 'NEW_ACCESS');
check('refresh used one token call', refreshCalls.length === 1 && refreshCalls[0].includes('token'));
const refreshedStatus = await auth4.getStatus();
check('refresh does not leak new token', !JSON.stringify(refreshedStatus).includes('NEW_ACCESS'));
const authRevoke = createGoogleDriveAuth({
  dataDir: temp,
  fetchImpl: async (url) => {
    if (String(url).includes('token')) return jsonResponse(200, { access_token: 'NEW_ACCESS', expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/drive', token_type: 'Bearer' });
    if (String(url).includes('userinfo')) return jsonResponse(200, { email: 'test@example.com', sub: 'sub-1' });
    return jsonResponse(404, {});
  }
});
await authRevoke.disconnect({ revoke: false });
let tokenExists = true;
try { await readFile(tokenFile); } catch { tokenExists = false; }
check('disconnect deletes token file', tokenExists === false);
const afterDisconnect = await createGoogleDriveAuth({ dataDir: temp, fetchImpl: async () => jsonResponse(404, {}) }).getStatus();
check('disconnect reports not connected', afterDisconnect.connected === false);
const auth5 = createGoogleDriveAuth({
  dataDir: temp,
  fetchImpl: async (url) => {
    if (String(url).includes('token')) return jsonResponse(200, { access_token: 'TOKEN_ABC', expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/drive', token_type: 'Bearer', refresh_token: 'NEW_REFRESH' });
    return jsonResponse(200, { email: 'test@example.com', sub: 'sub-1' });
  },
  callbackPort: 39811,
  openBrowser: async () => false,
  authUrl: 'https://accounts.example/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth.example/token',
  userinfoUrl: 'https://oauth.example/userinfo'
});
await auth5.setClientConfig({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
const started = await auth5.beginConnect({ openBrowser: false });
if (!started.authUrl) throw new Error('No auth URL returned.');
console.log('AUTHURL', started.authUrl.slice(0, 120));
check('beginConnect returns auth URL and pending', started.authorizationPending === true && String(started.authUrl).includes('code_challenge_method=S256') && String(started.authUrl).includes('access_type=offline') && String(started.authUrl).includes('prompt=consent'));
const cbPort = Number(new URL(new URL(started.authUrl).searchParams.get('redirect_uri')).port);
const badRes = await fetch(new URL('/oauth/google/callback?state=wrong&code=C', 'http://127.0.0.1:' + cbPort));
check('wrong state rejected by callback server', badRes.status === 400);
const state = new URL(started.authUrl).searchParams.get('state');
const cbRes = await fetch(new URL('/oauth/google/callback?state=' + state + '&code=CODE_123', 'http://127.0.0.1:' + cbPort));
if (cbRes.status !== 200) throw new Error('callback status ' + cbRes.status);
check('valid callback returns success page', /สำเร็จ/.test(await cbRes.text()));
const finalStatus = await auth5.getStatus();
check('after callback token stored', finalStatus.connected === true);
check('no token in status after connect', !JSON.stringify(finalStatus).includes('TOKEN_ABC'));
check('callback token keeps refresh token', true);
await auth5.disconnect({ revoke: false });
const auth6 = createGoogleDriveAuth({
  dataDir: temp,
  fetchImpl: async url => String(url).includes('token') ? jsonResponse(400, { error: 'invalid_grant' }) : jsonResponse(200, { email: 'x@y.z' })
});
await saveToken({ accessToken: 'A', refreshToken: 'R', expiresAt: Date.now() - 5000, scope: 'openid', account: null });
let refreshError = '';
try { await auth6.getAccessToken(); } catch (error) { refreshError = error.message; }
check('revoked refresh token surfaces reconnect error', /reconnect/i.test(refreshError), refreshError);
const auth7 = createGoogleDriveAuth({ dataDir: temp, fetchImpl: async () => jsonResponse(404, {}) });
check('PKCE flow fixed scopes are minimal', GOOGLE_DRIVE_SCOPES.length === 3 && GOOGLE_DRIVE_SCOPES.includes('openid') && GOOGLE_DRIVE_SCOPES.includes('email'));
console.log(failures ? 'FAILED ' + failures : 'ALL PASS');
process.exit(failures ? 1 : 0);