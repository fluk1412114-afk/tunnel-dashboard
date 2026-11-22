const input = document.querySelector('#token');
const statusEl = document.querySelector('#status');
chrome.storage.local.get('token').then(v => { input.value = v.token || ''; refresh(); });
document.querySelector('#save').addEventListener('click', async () => {
  if (!input.value.trim()) { statusEl.textContent = 'Paste the pairing token first.'; return; }
  const granted = await chrome.permissions.request({ origins: ['http://*/*', 'https://*/*'] });
  if (!granted) { statusEl.textContent = 'Site access was not granted.'; return; }
  await chrome.runtime.sendMessage({ type: 'td-save-token', token: input.value });
  await refresh();
});
async function refresh() {
  const result = await chrome.runtime.sendMessage({ type: 'td-status' });
  statusEl.textContent = result.connected ? 'Connected to local MCP Bridge.' : (result.error || 'Waiting for Bridge connection...');
}
