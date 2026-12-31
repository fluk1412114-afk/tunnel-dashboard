import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('desktop packaging includes TD Central Memory files', async () => {
  const desktop = await fs.readFile(path.join(root, 'scripts', 'Build-Desktop.ps1'), 'utf8');
  assert.ok(desktop.includes("td-memory.mjs"));
  assert.ok(desktop.includes("Stop-TunnelDashboardProcesses.ps1"));
  assert.ok(desktop.includes("ai-memory"));
  const portable = await fs.readFile(path.join(root, 'scripts', 'Build-Portable.ps1'), 'utf8');
  assert.ok(portable.includes('scripts/td-memory.mjs'));
  assert.ok(portable.includes('docs/ai-memory/index.md'));
});

test('NSIS uninstall hook removes install leftovers without touching user memory', async () => {
  const tauri = JSON.parse(await fs.readFile(path.join(root, 'apps', 'desktop', 'src-tauri', 'tauri.conf.json'), 'utf8'));
  assert.equal(tauri.bundle.windows.nsis.installerHooks, 'nsis/hooks.nsh');
  const hooks = await fs.readFile(path.join(root, 'apps', 'desktop', 'src-tauri', 'nsis', 'hooks.nsh'), 'utf8');
  assert.ok(hooks.includes('!macro NSIS_HOOK_PREUNINSTALL'));
  assert.ok(hooks.includes('Stop-TunnelDashboardProcesses.ps1'));
  assert.ok(hooks.includes('!macro NSIS_HOOK_POSTUNINSTALL'));
  assert.ok(hooks.includes('RMDir /r /REBOOTOK "$INSTDIR\\backend"'));
  assert.ok(hooks.includes('RMDir /r /REBOOTOK "$INSTDIR\\backups"'));
  assert.ok(!/APPDATA|TunnelDashboard\\memory/i.test(hooks.replace(/;.*$/gm, '')));
});