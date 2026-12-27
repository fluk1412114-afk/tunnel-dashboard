import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { nativeCaptureEnabled } from '../remote-mcp-bridge/screen-stream.mjs';

const previous = process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE;
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'td-capture-setting-'));
try {
  delete process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE;
  assert.equal(nativeCaptureEnabled(root), true, 'default is native when no settings file exists');
  await fs.writeFile(path.join(root, 'dashboard-settings.json'), JSON.stringify({ nativeCaptureEnabled: false }));
  assert.equal(nativeCaptureEnabled(root), false, 'settings false selects legacy');
  await fs.writeFile(path.join(root, 'dashboard-settings.json'), JSON.stringify({ nativeCaptureEnabled: true }));
  assert.equal(nativeCaptureEnabled(root), true, 'settings true selects native');
  process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE = '0';
  assert.equal(nativeCaptureEnabled(root), false, 'env 0 overrides settings');
  process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE = '1';
  assert.equal(nativeCaptureEnabled(root), true, 'env 1 overrides settings');
  console.log(JSON.stringify({ pass: true, checks: 5 }));
} finally {
  if (previous === undefined) delete process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE;
  else process.env.TUNNEL_DASHBOARD_NATIVE_CAPTURE = previous;
  await fs.rm(root, { recursive: true, force: true });
}
