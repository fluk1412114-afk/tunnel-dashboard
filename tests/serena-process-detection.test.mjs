import test from 'node:test';
import assert from 'node:assert/strict';
import {isSerenaLanguageServerCommandLine,isOrphanedProcess} from '../server.mjs';

test('recognizes Serena SolidLSP PowerShellEditorServices command line',()=>{
  const commandLine = `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo -NoProfile -File "C:\\Users\\Watit\\.serena\\cache\\powershell\\Start-EditorServices.ps1" -HostName 'SolidLSP'`;
  assert.equal(isSerenaLanguageServerCommandLine(commandLine),true);
});

test('does not recognize Tunnel Dashboard PowerShell helper command line',()=>{
  const commandLine = `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "D:\\WATIT\\Downloads\\tunnel-dashboard-main\\scripts\\TunnelDashboard-Tray.ps1"`;
  assert.equal(isSerenaLanguageServerCommandLine(commandLine),false);
});

test('does not recognize an empty command line',()=>{
  assert.equal(isSerenaLanguageServerCommandLine(''),false);
});

test('detects a missing parent process without flagging a live parent',()=>{
  const alive = new Set([100,200]);
  assert.equal(isOrphanedProcess(100,alive),false);
  assert.equal(isOrphanedProcess(999,alive),true);
  assert.equal(isOrphanedProcess(0,alive),true);
});
