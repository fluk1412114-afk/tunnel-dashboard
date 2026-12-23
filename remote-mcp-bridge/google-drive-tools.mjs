import { createGoogleDriveAuth, openExternalUrl } from './google-drive-auth.mjs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;

const output = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const fail = message => ({ isError: true, content: [{ type: 'text', text: String(message) }] });

function safeId(value) {
  const v = String(value || '').trim();
  if (!/^[A-Za-z0-9._-]+$/.test(v)) throw new Error('Invalid Google Drive file id.');
  return v;
}
function safeName(value) {
  const v = String(value || '').trim();
  if (!v || v.length > 255 || /[\\/]/.test(v)) throw new Error('Invalid file name.');
  return v;
}
function isFolder(mime) { return mime === 'application/vnd.google-apps.folder'; }
function isWorkspace(mime) { return String(mime || '').startsWith('application/vnd.google-apps.'); }

async function driveFetch(auth, url, init = {}, retry = true) {
  const token = await auth.getAccessToken();
  const headers = { ...(init.headers || {}), authorization: 'Bearer ' + token.accessToken };
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401 && retry) {
    await auth.getAccessToken({ forceRefresh: true });
    return driveFetch(auth, url, init, false);
  }
  if (res.status === 429 && retry) {
    const wait = Number(res.headers.get('retry-after') || 1) * 1000;
    await new Promise(r => setTimeout(r, Math.min(wait, 5000)));
    return driveFetch(auth, url, init, false);
  }
  return res;
}
async function driveJson(auth, url, init = {}) {
  const res = await driveFetch(auth, url, init);
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) throw new Error('Google Drive API failed: ' + (data.error?.message || data.error || ('HTTP ' + res.status)));
  return data;
}

export function registerGoogleDriveTools(server, { schema: z, auth } = {}) {
  const drive = auth || createGoogleDriveAuth({ dataDir: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.data', 'google-drive'), openBrowser: openExternalUrl });

  // --- Account tools (Phase 1) ---
  server.registerTool('google_drive_status', { title: 'Google Drive Status', description: 'Show Google Drive Connector status.', inputSchema: z.object({}), annotations: { readOnlyHint: true } }, async () => {
    try { return output(await drive.getStatus()); } catch (e) { return fail('Google Drive status failed: ' + (e?.message || e)); }
  });
  server.registerTool('google_drive_connect', { title: 'Connect Google Drive', description: 'Start Google OAuth authorization.', inputSchema: z.object({ openBrowser: z.boolean().optional(), waitMs: z.number().int().min(0).max(120000).optional() }) }, async ({ openBrowser = true, waitMs = 0 } = {}) => {
    try {
      const started = await drive.beginConnect({ openBrowser });
      if (started.connected) return output({ status: 'connected', ...started });
      if (waitMs > 0) {
        const deadline = Date.now() + waitMs;
        while (Date.now() < deadline) {
          await new Promise(r => setTimeout(r, 1000));
          const st = await drive.getStatus();
          if (st.connected) return output({ status: 'connected', ...st });
          if (!st.authorizationPending) return output({ status: st.error ? 'error' : 'pending_timeout', ...st });
        }
      }
      const st = await drive.getStatus();
      return output({ status: st.connected ? 'connected' : 'pending', ...st, authUrl: started.authUrl, redirectUri: started.redirectUri, message: st.connected ? 'Google Drive is connected.' : 'Open authUrl in a browser, approve access, then call google_drive_status.' });
    } catch (e) { return fail('Google Drive connect failed: ' + (e?.message || e)); }
  });
  server.registerTool('google_drive_disconnect', { title: 'Disconnect Google Drive', description: 'Disconnect and revoke token.', inputSchema: z.object({ revoke: z.boolean().optional() }) }, async ({ revoke = true } = {}) => {
    try { const st = await drive.disconnect({ revoke }); return output({ status: 'disconnected', ...st }); } catch (e) { return fail('Google Drive disconnect failed: ' + (e?.message || e)); }
  });
  server.registerTool('google_drive_account_info', { title: 'Google Drive Account Info', description: 'Show connected account.', inputSchema: z.object({}), annotations: { readOnlyHint: true } }, async () => {
    try {
      const st = await drive.getStatus();
      if (!st.connected) return fail('Google Drive is not connected. Call google_drive_connect first.');
      return output(await drive.getAccountInfo());
    } catch (e) { return fail('Google Drive account info failed: ' + (e?.message || e)); }
  });

  // --- Search / Browse ---
  server.registerTool('google_drive_search', { title: 'Search Google Drive', description: 'Search files by name/type/date/folder.', inputSchema: z.object({
    query: z.string().optional().describe('Free-text name search'),
    mimeType: z.string().optional(),
    folderId: z.string().optional(),
    modifiedAfter: z.string().optional().describe('ISO date'),
    sharedWithMe: z.boolean().optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    pageToken: z.string().optional()
  }), annotations: { readOnlyHint: true } }, async ({ query, mimeType, folderId, modifiedAfter, sharedWithMe, pageSize = 25, pageToken } = {}) => {
    try {
      const parts = ['trashed = false'];
      if (query) parts.push(`name contains '${String(query).replace(/'/g, "\\'")}'`);
      if (mimeType) parts.push(`mimeType = '${mimeType}'`);
      if (folderId) parts.push(`'${safeId(folderId)}' in parents`);
      if (modifiedAfter) parts.push(`modifiedTime > '${modifiedAfter}'`);
      if (sharedWithMe) parts.push('sharedWithMe');
      const params = new URLSearchParams({ q: parts.join(' and '), pageSize: String(pageSize), fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,parents,owners,shared,starred,webViewLink)' });
      if (pageToken) params.set('pageToken', pageToken);
      const data = await driveJson(drive, `${DRIVE_API}/files?${params}`);
      return output({ files: data.files || [], nextPageToken: data.nextPageToken || null, count: (data.files || []).length });
    } catch (e) { return fail('Google Drive search failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_list_files', { title: 'List Google Drive Files', description: 'List files in a folder.', inputSchema: z.object({
    folderId: z.string().optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    pageToken: z.string().optional(),
    orderBy: z.string().optional()
  }), annotations: { readOnlyHint: true } }, async ({ folderId, pageSize = 50, pageToken, orderBy } = {}) => {
    try {
      const parts = ['trashed = false'];
      if (folderId) parts.push(`'${safeId(folderId)}' in parents`);
      const params = new URLSearchParams({ q: parts.join(' and '), pageSize: String(pageSize), fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,parents,webViewLink)' });
      if (pageToken) params.set('pageToken', pageToken);
      if (orderBy) params.set('orderBy', orderBy);
      const data = await driveJson(drive, `${DRIVE_API}/files?${params}`);
      return output({ files: data.files || [], nextPageToken: data.nextPageToken || null });
    } catch (e) { return fail('Google Drive list files failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_get_file', { title: 'Get Google Drive File', description: 'Get file metadata.', inputSchema: z.object({ fileId: z.string(), fields: z.string().optional() }) }, async ({ fileId, fields } = {}) => {
    try {
      const id = safeId(fileId);
      const f = fields || 'id,name,mimeType,size,modifiedTime,createdTime,parents,owners,shared,starred,webViewLink,md5Checksum,version';
      const data = await driveJson(drive, `${DRIVE_API}/files/${id}?fields=${encodeURIComponent(f)}`);
      return output(data);
    } catch (e) { return fail('Google Drive get file failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_list_folders', { title: 'List Google Drive Folders', description: 'List folders.', inputSchema: z.object({ parentId: z.string().optional(), pageSize: z.number().int().min(1).max(100).optional(), pageToken: z.string().optional() }) }, async ({ parentId, pageSize = 50, pageToken } = {}) => {
    try {
      const parts = ["mimeType = 'application/vnd.google-apps.folder'", 'trashed = false'];
      if (parentId) parts.push(`'${safeId(parentId)}' in parents`);
      const params = new URLSearchParams({ q: parts.join(' and '), pageSize: String(pageSize), fields: 'nextPageToken,files(id,name,modifiedTime,parents,webViewLink)' });
      if (pageToken) params.set('pageToken', pageToken);
      const data = await driveJson(drive, `${DRIVE_API}/files?${params}`);
      return output({ folders: data.files || [], nextPageToken: data.nextPageToken || null });
    } catch (e) { return fail('Google Drive list folders failed: ' + (e?.message || e)); }
  });

  // --- File Operations ---
  server.registerTool('google_drive_download', { title: 'Download Google Drive File', description: 'Download file content (base64).', inputSchema: z.object({ fileId: z.string(), maxSizeBytes: z.number().int().optional() }) }, async ({ fileId, maxSizeBytes } = {}) => {
    try {
      const id = safeId(fileId);
      const meta = await driveJson(drive, `${DRIVE_API}/files/${id}?fields=id,name,mimeType,size`);
      const size = Number(meta.size || 0);
      const limit = maxSizeBytes || MAX_DOWNLOAD_BYTES;
      if (size && size > limit) throw new Error(`File too large (${size} bytes > ${limit}).`);
      const res = await driveFetch(drive, `${DRIVE_API}/files/${id}?alt=media`);
      if (!res.ok) { const t = await res.text(); throw new Error('Download failed: ' + t.slice(0, 200)); }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > limit) throw new Error(`File too large (${buf.length} bytes > ${limit}).`);
      return output({ id: meta.id, name: meta.name, mimeType: meta.mimeType, size: buf.length, contentBase64: buf.toString('base64') });
    } catch (e) { return fail('Google Drive download failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_upload', { title: 'Upload Google Drive File', description: 'Upload a file (base64 or text).', inputSchema: z.object({
    name: z.string(), contentBase64: z.string().optional(), contentText: z.string().optional(),
    mimeType: z.string().optional(), parents: z.array(z.string()).optional()
  }) }, async ({ name, contentBase64, contentText, mimeType, parents } = {}) => {
    try {
      const n = safeName(name);
      const mime = mimeType || 'application/octet-stream';
      let buf;
      if (contentBase64) buf = Buffer.from(contentBase64, 'base64');
      else if (contentText != null) buf = Buffer.from(contentText, 'utf8');
      else throw new Error('contentBase64 or contentText is required.');
      const metadata = { name: n, mimeType: mime };
      if (parents && parents.length) metadata.parents = parents.map(safeId);
      const boundary = 'td_boundary_' + Date.now();
      const metaPart = JSON.stringify(metadata);
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaPart}\r\n--${boundary}\r\nContent-Type: ${mime}\r\nContent-Transfer-Encoding: base64\r\n\r\n`),
        buf,
        Buffer.from(`\r\n--${boundary}--`)
      ]);
      const params = new URLSearchParams({ uploadType: 'multipart', fields: 'id,name,mimeType,size,webViewLink' });
      const res = await driveFetch(drive, `${UPLOAD_API}/files?${params}`, {
        method: 'POST',
        headers: { 'content-type': `multipart/related; boundary=${boundary}` },
        body
      });
      const text = await res.text();
      let data = {};
      try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
      if (!res.ok) throw new Error('Upload failed: ' + (data.error?.message || data.error || ('HTTP ' + res.status)));
      return output(data);
    } catch (e) { return fail('Google Drive upload failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_create_file', { title: 'Create Google Drive File', description: 'Create an empty file with metadata.', inputSchema: z.object({ name: z.string(), mimeType: z.string().optional(), parents: z.array(z.string()).optional(), contentText: z.string().optional() }) }, async ({ name, mimeType, parents, contentText } = {}) => {
    try {
      if (contentText != null) {
        const buf = Buffer.from(contentText, 'utf8');
        const mime = mimeType || 'text/plain';
        const metadata = { name: safeName(name), mimeType: mime };
        if (parents && parents.length) metadata.parents = parents.map(safeId);
        const boundary = 'td_boundary_' + Date.now();
        const metaPart = JSON.stringify(metadata);
        const body = Buffer.concat([
          Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaPart}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`),
          buf,
          Buffer.from(`\r\n--${boundary}--`)
        ]);
        const params = new URLSearchParams({ uploadType: 'multipart', fields: 'id,name,mimeType,size,webViewLink' });
        const res = await driveFetch(drive, `${UPLOAD_API}/files?${params}`, { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body });
        const text = await res.text();
        let data = {};
        try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
        if (!res.ok) throw new Error('Create failed: ' + (data.error?.message || data.error || ('HTTP ' + res.status)));
        return output(data);
      }
      const metadata = { name: safeName(name) };
      if (mimeType) metadata.mimeType = mimeType;
      if (parents && parents.length) metadata.parents = parents.map(safeId);
      const data = await driveJson(drive, `${DRIVE_API}/files?fields=id,name,mimeType,size,webViewLink`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(metadata) });
      return output(data);
    } catch (e) { return fail('Google Drive create file failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_create_folder', { title: 'Create Google Drive Folder', description: 'Create a folder.', inputSchema: z.object({ name: z.string(), parents: z.array(z.string()).optional() }) }, async ({ name, parents } = {}) => {
    try {
      const metadata = { name: safeName(name), mimeType: 'application/vnd.google-apps.folder' };
      if (parents && parents.length) metadata.parents = parents.map(safeId);
      const data = await driveJson(drive, `${DRIVE_API}/files?fields=id,name,mimeType,webViewLink`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(metadata) });
      return output(data);
    } catch (e) { return fail('Google Drive create folder failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_move_file', { title: 'Move Google Drive File', description: 'Move file to new parents.', inputSchema: z.object({ fileId: z.string(), newParents: z.array(z.string()), removeParents: z.array(z.string()).optional() }) }, async ({ fileId, newParents, removeParents } = {}) => {
    try {
      const id = safeId(fileId);
      const params = new URLSearchParams({ addParents: newParents.map(safeId).join(','), fields: 'id,name,parents' });
      if (removeParents && removeParents.length) params.set('removeParents', removeParents.map(safeId).join(','));
      const data = await driveJson(drive, `${DRIVE_API}/files/${id}?${params}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) });
      return output(data);
    } catch (e) { return fail('Google Drive move failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_copy_file', { title: 'Copy Google Drive File', description: 'Copy a file.', inputSchema: z.object({ fileId: z.string(), name: z.string().optional(), parents: z.array(z.string()).optional() }) }, async ({ fileId, name, parents } = {}) => {
    try {
      const id = safeId(fileId);
      const body = {};
      if (name) body.name = safeName(name);
      if (parents && parents.length) body.parents = parents.map(safeId);
      const data = await driveJson(drive, `${DRIVE_API}/files/${id}/copy?fields=id,name,mimeType,size,webViewLink`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return output(data);
    } catch (e) { return fail('Google Drive copy failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_rename_file', { title: 'Rename Google Drive File', description: 'Rename a file.', inputSchema: z.object({ fileId: z.string(), name: z.string() }) }, async ({ fileId, name } = {}) => {
    try {
      const id = safeId(fileId);
      const data = await driveJson(drive, `${DRIVE_API}/files/${id}?fields=id,name`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: safeName(name) }) });
      return output(data);
    } catch (e) { return fail('Google Drive rename failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_delete_file', { title: 'Delete Google Drive File', description: 'Permanently delete a file.', inputSchema: z.object({ fileId: z.string(), confirm: z.boolean().optional() }) }, async ({ fileId, confirm } = {}) => {
    try {
      if (!confirm) return fail('Set confirm=true to permanently delete.');
      const id = safeId(fileId);
      const res = await driveFetch(drive, `${DRIVE_API}/files/${id}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 204) { const t = await res.text(); throw new Error('Delete failed: ' + t.slice(0, 200)); }
      return output({ id, deleted: true });
    } catch (e) { return fail('Google Drive delete failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_trash_file', { title: 'Trash Google Drive File', description: 'Move file to trash.', inputSchema: z.object({ fileId: z.string() }) }, async ({ fileId } = {}) => {
    try {
      const id = safeId(fileId);
      const data = await driveJson(drive, `${DRIVE_API}/files/${id}?fields=id,name,trashed`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
      return output(data);
    } catch (e) { return fail('Google Drive trash failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_restore_file', { title: 'Restore Google Drive File', description: 'Restore file from trash.', inputSchema: z.object({ fileId: z.string() }) }, async ({ fileId } = {}) => {
    try {
      const id = safeId(fileId);
      const data = await driveJson(drive, `${DRIVE_API}/files/${id}?fields=id,name,trashed`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trashed: false }) });
      return output(data);
    } catch (e) { return fail('Google Drive restore failed: ' + (e?.message || e)); }
  });

  // --- Sharing / Permissions ---
  server.registerTool('google_drive_get_permissions', { title: 'Get Google Drive Permissions', description: 'List permissions of a file.', inputSchema: z.object({ fileId: z.string() }) }, async ({ fileId } = {}) => {
    try {
      const id = safeId(fileId);
      const data = await driveJson(drive, `${DRIVE_API}/files/${id}/permissions?fields=permissions(id,type,role,emailAddress,domain,displayName)`);
      return output({ permissions: data.permissions || [] });
    } catch (e) { return fail('Google Drive get permissions failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_share_file', { title: 'Share Google Drive File', description: 'Share file with a user/domain/anyone.', inputSchema: z.object({
    fileId: z.string(), type: z.enum(['user', 'group', 'domain', 'anyone']), role: z.enum(['owner', 'organizer', 'fileOrganizer', 'writer', 'commenter', 'reader']),
    emailAddress: z.string().optional(), domain: z.string().optional(), sendNotificationEmail: z.boolean().optional()
  }) }, async ({ fileId, type, role, emailAddress, domain, sendNotificationEmail } = {}) => {
    try {
      const id = safeId(fileId);
      const body = { type, role };
      if (emailAddress) body.emailAddress = emailAddress;
      if (domain) body.domain = domain;
      const params = new URLSearchParams({ fields: 'id,type,role,emailAddress' });
      if (sendNotificationEmail !== undefined) params.set('sendNotificationEmail', String(sendNotificationEmail));
      const data = await driveJson(drive, `${DRIVE_API}/files/${id}/permissions?${params}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return output(data);
    } catch (e) { return fail('Google Drive share failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_update_permission', { title: 'Update Google Drive Permission', description: 'Update a permission role.', inputSchema: z.object({ fileId: z.string(), permissionId: z.string(), role: z.string() }) }, async ({ fileId, permissionId, role } = {}) => {
    try {
      const id = safeId(fileId);
      const pid = safeId(permissionId);
      const data = await driveJson(drive, `${DRIVE_API}/files/${id}/permissions/${pid}?fields=id,role`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role }) });
      return output(data);
    } catch (e) { return fail('Google Drive update permission failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_remove_permission', { title: 'Remove Google Drive Permission', description: 'Remove a permission.', inputSchema: z.object({ fileId: z.string(), permissionId: z.string(), confirm: z.boolean().optional() }) }, async ({ fileId, permissionId, confirm } = {}) => {
    try {
      if (!confirm) return fail('Set confirm=true to remove permission.');
      const id = safeId(fileId);
      const pid = safeId(permissionId);
      const res = await driveFetch(drive, `${DRIVE_API}/files/${id}/permissions/${pid}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 204) { const t = await res.text(); throw new Error('Remove permission failed: ' + t.slice(0, 200)); }
      return output({ fileId: id, permissionId: pid, removed: true });
    } catch (e) { return fail('Google Drive remove permission failed: ' + (e?.message || e)); }
  });

  // --- Workspace / Metadata / Storage ---
  server.registerTool('google_drive_export_file', { title: 'Export Google Drive File', description: 'Export Google Workspace file (Docs/Sheets/Slides) to standard format.', inputSchema: z.object({ fileId: z.string(), mimeType: z.string() }) }, async ({ fileId, mimeType } = {}) => {
    try {
      const id = safeId(fileId);
      const meta = await driveJson(drive, `${DRIVE_API}/files/${id}?fields=id,name,mimeType`);
      if (!isWorkspace(meta.mimeType)) throw new Error('File is not a Google Workspace file.');
      const res = await driveFetch(drive, `${DRIVE_API}/files/${id}/export?mimeType=${encodeURIComponent(mimeType)}`);
      if (!res.ok) { const t = await res.text(); throw new Error('Export failed: ' + t.slice(0, 200)); }
      const buf = Buffer.from(await res.arrayBuffer());
      return output({ id: meta.id, name: meta.name, sourceMimeType: meta.mimeType, exportMimeType: mimeType, size: buf.length, contentBase64: buf.toString('base64') });
    } catch (e) { return fail('Google Drive export failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_get_file_metadata', { title: 'Get Google Drive File Metadata', description: 'Get detailed file metadata.', inputSchema: z.object({ fileId: z.string() }) }, async ({ fileId } = {}) => {
    try {
      const id = safeId(fileId);
      const fields = 'id,name,mimeType,size,modifiedTime,createdTime,parents,owners,shared,starred,webViewLink,md5Checksum,version,description,properties,appProperties,capabilities';
      const data = await driveJson(drive, `${DRIVE_API}/files/${id}?fields=${encodeURIComponent(fields)}`);
      return output(data);
    } catch (e) { return fail('Google Drive metadata failed: ' + (e?.message || e)); }
  });

  server.registerTool('google_drive_get_storage_info', { title: 'Get Google Drive Storage Info', description: 'Get storage quota info.', inputSchema: z.object({}) }, async () => {
    try {
      const data = await driveJson(drive, `${DRIVE_API}/about?fields=storageQuota,user`);
      return output(data);
    } catch (e) { return fail('Google Drive storage info failed: ' + (e?.message || e)); }
  });

  return drive;
}
