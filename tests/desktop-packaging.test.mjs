import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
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

test('build scripts pin both native executable hashes to the checked-in binaries', async () => {
  const hashOf = async file => createHash('sha256').update(await fs.readFile(path.join(root, file))).digest('hex').toUpperCase();
  const nativeHash = await hashOf('experiments/blood-native-capture/live-service/td-native-live.exe');
  const bloodHash = await hashOf('experiments/blood-computer-control/td-blood-control-v2.exe');
  const portable = await fs.readFile(path.join(root, 'scripts', 'Build-Portable.ps1'), 'utf8');
  const desktop = await fs.readFile(path.join(root, 'scripts', 'Build-Desktop.ps1'), 'utf8');
  const readme = await fs.readFile(path.join(root, 'experiments', 'README.md'), 'utf8');
  assert.ok(portable.includes(`$ExpectedNativeCaptureSha256 = '${nativeHash}'`));
  assert.ok(portable.includes(`$ExpectedBloodControlSha256 = '${bloodHash}'`));
  assert.ok(desktop.includes(`$ExpectedBloodControlSha256 = '${bloodHash}'`));
  const validate = await fs.readFile(path.join(root, 'scripts', 'Validate-Desktop.ps1'), 'utf8');
  assert.ok(validate.includes(nativeHash));
  assert.ok(validate.includes(bloodHash));
  assert.ok(readme.includes(nativeHash));
  assert.ok(readme.includes(bloodHash));
  assert.ok(portable.includes('experiments/blood-computer-control/td-blood-control-v2.exe'));
});

test('portable build excludes non-production experiment binaries and logs', async () => {
  const portable = await fs.readFile(path.join(root, 'scripts', 'Build-Portable.ps1'), 'utf8');
  for (const token of [
    'experiments/blood-native-spike',
    'td-native-capture.exe',
    'td-persistent-capture.exe',
    'phase5-stability.exe',
    'phase6-ipc-capture.exe',
    'td-blood-control.exe',
    '*.log',
    '*.err'
  ]) {
    assert.ok(portable.includes(token), 'Build-Portable.ps1 must exclude ' + token);
  }
  assert.ok(portable.includes('experiments/blood-native-capture/live-service/td-native-live.exe'), 'production native capture stays in the package');
  assert.ok(portable.includes('experiments/blood-computer-control/td-blood-control-v2.exe'), 'production Blood control stays in the package');
});

test('portable and desktop builds exclude the separate Blood experiment clone', async () => {
  const portable = await fs.readFile(path.join(root, 'scripts', 'Build-Portable.ps1'), 'utf8');
  assert.ok(portable.includes("'Tunnel Dashboard (TD) BLOOD'"));
  assert.ok(portable.includes('# Build backups and the separate source clone are not part of the shipped app.'));
});

test('NSIS uninstall hook removes install leftovers without touching user memory', async () => {
  const tauri = JSON.parse(await fs.readFile(path.join(root, 'apps', 'desktop', 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const desktop = await fs.readFile(path.join(root, 'scripts', 'Build-Desktop.ps1'), 'utf8');
  assert.ok(desktop.includes("Join-Path $ProjectRoot 'releases'"), 'Build-Desktop.ps1 must copy installers to releases/');
  assert.ok(desktop.includes('RELEASE_INSTALLER='), 'Build-Desktop.ps1 must print the copied installer path');
  assert.ok(desktop.includes('$_.Name -match $versionPattern'), 'Build-Desktop.ps1 must copy only installers matching the current app version');
  assert.equal(tauri.bundle.windows.nsis.installerHooks, 'nsis/hooks.nsh');
  const hooks = await fs.readFile(path.join(root, 'apps', 'desktop', 'src-tauri', 'nsis', 'hooks.nsh'), 'utf8');
  assert.ok(hooks.includes('!macro NSIS_HOOK_PREUNINSTALL'));
  assert.ok(hooks.includes('Stop-TunnelDashboardProcesses.ps1'));
  assert.ok(hooks.includes('!macro NSIS_HOOK_POSTUNINSTALL'));
  assert.ok(hooks.includes('RMDir /r /REBOOTOK "$INSTDIR\\backend"'));
  assert.ok(hooks.includes('RMDir /r /REBOOTOK "$INSTDIR\\backups"'));
  assert.ok(!/APPDATA|TunnelDashboard\\memory/i.test(hooks.replace(/;.*$/gm, '')));
});
test('privileged helper uses per-machine installers and protected ACLs', async () => {
  const tauri = JSON.parse(await fs.readFile(path.join(root, 'apps', 'desktop', 'src-tauri', 'tauri.conf.json'), 'utf8'));
  assert.equal(tauri.bundle.windows.nsis.installMode, 'perMachine');
  assert.deepEqual(tauri.bundle.windows.wix.fragmentPaths, ['wix/per-machine-security.wxs']);
  assert.deepEqual(tauri.bundle.windows.wix.componentRefs, ['PerMachineSecurityComponent']);

  const hooks = await fs.readFile(path.join(root, 'apps', 'desktop', 'src-tauri', 'nsis', 'hooks.nsh'), 'utf8');
  assert.ok(hooks.includes('!macro NSIS_HOOK_POSTINSTALL'));
  assert.ok(hooks.includes('icacls.exe'));
  assert.ok(hooks.includes('/inheritance:r'));
  assert.ok(hooks.includes('*S-1-5-18:(OI)(CI)F'));
  assert.ok(hooks.includes('*S-1-5-32-544:(OI)(CI)F'));
  assert.ok(hooks.includes('*S-1-5-32-545:(OI)(CI)RX'));

  const wix = await fs.readFile(path.join(root, 'apps', 'desktop', 'src-tauri', 'wix', 'per-machine-security.wxs'), 'utf8');
  assert.ok(wix.includes('SetProperty Id="INSTALLDIR"'));
  assert.ok(wix.includes('AppData\\Local'));
  assert.ok(wix.includes('SecurePrivilegedHelperAcl'));
  assert.ok(wix.includes('Impersonate="no"'));
  assert.ok(wix.includes('After="InstallFiles"'));
  assert.ok(wix.includes('icacls.exe'));
  const desktop = await fs.readFile(path.join(root, 'scripts', 'Build-Desktop.ps1'), 'utf8');
  assert.ok(desktop.includes("installMode -ne 'perMachine'"));
  assert.ok(desktop.includes("wix/per-machine-security.wxs"));
});
