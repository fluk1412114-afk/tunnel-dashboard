import { randomUUID } from 'node:crypto';
import { McpServer, inputRequired, acceptedContent } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import net from 'node:net';
import * as z from 'zod/v4';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { appendRotatingJsonl } from './activity-log.mjs';
import { registerUpstreamTools, closeUpstreams, getUpstreamStatuses } from './upstreams.mjs';
import { startClaudeHttpGateway } from './claude-http.mjs';
import { registerSkillsTools } from './skills.mjs';
import { registerTaskTools } from './tasks.mjs';
import { registerComputerTools } from './computer-tools.mjs';
import { startBloodControlWorker } from './blood-control-ipc.mjs';
import { dispatchSendKeys } from './sendkeys-to-virtual-keys.mjs';
import { shouldYieldControlToUser, isDesktopActionAllowed, isObservationAction } from './shared-control-policy.mjs';
import { configureAuditLog, configureHarnessRegistry, loadHarnessRegistry, registerHarness, registerSafetyGateTools, classifyRisk, requiresApproval, consumeApproval, consumeHarnessEvidence, auditLog, revokeAllApprovals, sanitizeGateParams } from './safety-gate.mjs';
import { setControlCheckHook, activateSafetyStop, resetSafetyStop } from './tasks.mjs';
import { startScreenStream } from './screen-stream.mjs';
import { registerCodeTools } from './code-tools.mjs';
import { registerLspTools } from './lsp-tools.mjs';
import { registerMemoryTools } from './memory-tools.mjs';
import { createPowerShellJobManager, registerPowerShellJobTools } from './background-jobs.mjs';
import { TOOL_META_KEY, withToolMetadata, buildToolRegistry, verifyToolRegistry } from './tool-registry.mjs';
import { getServiceSecurityDescriptor, closePrivilegedHelperSession } from './privileged-helper-client.mjs';

const USER = os.userInfo().username;
const PROFILE = process.env.USERPROFILE || os.homedir();
const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function resolveMemoryProject() {
  if (process.env.TUNNEL_DASHBOARD_MEMORY_PROJECT) return path.resolve(process.env.TUNNEL_DASHBOARD_MEMORY_PROJECT);
  if (existsSync(path.join(BACKEND_ROOT, 'runtime', 'node.exe'))) {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'TunnelDashboard', 'memory');
  }
  return path.resolve(process.env.TUNNEL_DASHBOARD_PROJECT || BACKEND_ROOT);
}
const PROJECT_ROOT = path.resolve(process.env.TUNNEL_DASHBOARD_PROJECT || BACKEND_ROOT);
const MEMORY_PROJECT = resolveMemoryProject();
const server = new McpServer({ name: 'remote', version: '1.0.0' });
const DATA_ROOT = path.resolve(process.env.TUNNEL_DASHBOARD_DATA_DIR || path.join(process.env.APPDATA || path.join(PROFILE, 'AppData', 'Roaming'), 'TunnelDashboard'));
const INSTANCE_ID = String(process.env.TUNNEL_DASHBOARD_INSTANCE_ID || 'legacy').replace(/[^a-zA-Z0-9_-]/g, '_');
const IS_LEGACY_INSTANCE = INSTANCE_ID === 'legacy';
// Desktop input, screen stream and Blood workers use host-global ports/files, so only the Legacy Bridge owns them.
const DESKTOP_SERVICES_ENABLED = IS_LEGACY_INSTANCE && process.env.TUNNEL_DASHBOARD_ENABLE_DESKTOP_CONTROL !== '0';
const USAGE_FILE = path.join(DATA_ROOT, 'usage.jsonl');
const ACTIVITY_FILE = path.join(DATA_ROOT, 'activity.jsonl');
const SESSION_USAGE_FILE = path.join(DATA_ROOT, 'session-usage.json');
const SESSION_STARTED_AT = new Date().toISOString();
await fs.mkdir(path.dirname(SESSION_USAGE_FILE), { recursive: true });
try {
  const sessionHandle = await fs.open(SESSION_USAGE_FILE, 'wx');
  try { await sessionHandle.writeFile(JSON.stringify({ startedAt: SESSION_STARTED_AT, inputTokens: 0, outputTokens: 0, totalTokens: 0 }), 'utf8'); }
  finally { await sessionHandle.close(); }
} catch (error) {
  if (error?.code !== 'EEXIST') throw error;
}

// Store only minimal, redacted operation metadata for the dashboard. Never store file contents or tool results.
function buildActivityDetails(name, args) {
  const input = args?.[0] && typeof args[0] === 'object' ? args[0] : {};
  const toolName = String(name).split('__').at(-1);
  if (toolName === 'work_trace') return { kind: 'work-trace', action: String(input.action || ''), goal: String(input.goal || '').slice(0, 1000), summary: String(input.summary || '').slice(0, 2000), rationale: String(input.rationale || '').slice(0, 1500) };
  const rawPath = input.path ?? input.file_path ?? input.relative_path ?? input.filePath ?? input.relativePath ?? input.target_path ?? input.targetPath;
  const filePath = typeof rawPath === 'string' ? rawPath.slice(0, 1200) : '';
  if (['run_powershell', 'run_powershell_batch', 'run_powershell_start', 'execute_shell_command', 'start_process'].includes(toolName)) {
    const command = String(input.command || (Array.isArray(input.commands) ? input.commands.join(String.fromCharCode(10)) : ''))
      .replace(/(Bearer\s+)[^\s"']+/gi, '$1[REDACTED]')
      .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|client[_-]?secret)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1[REDACTED]')
      .replace(/((?:--?|\/)(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|client[_-]?secret)\s+)(?:"[^"]*"|'[^']*'|[^\s]+)/gi, '$1[REDACTED]')
      .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
      .slice(0, 5000);
    return { kind: 'command', label: 'กำลังเรียกใช้คำสั่ง', command, cwd: String(input.cwd || PROJECT_ROOT).slice(0, 1200) };
  }
  if (['read_file', 'read_multiple_files'].includes(toolName)) {
    const paths = Array.isArray(input.paths) ? input.paths : [filePath];
    return { kind: 'file', action: 'read', label: 'กำลังอ่านไฟล์', path: paths.filter(Boolean).map(value => String(value).slice(0, 1200)).join('\n') };
  }
  if (['write_file', 'create_text_file'].includes(toolName)) return { kind: 'file', action: 'write', label: 'กำลังเขียนไฟล์', path: filePath };
  if (['edit_block', 'replace_content', 'replace_in_files'].includes(toolName)) return { kind: 'file', action: 'edit', label: 'กำลังแก้ไขไฟล์', path: filePath || 'ไฟล์ในโปรเจกต์' };
  if (['list_directory', 'list_dir'].includes(toolName)) return { kind: 'directory', action: 'list', label: 'กำลังแสดงรายการโฟลเดอร์', path: filePath || '.' };
  if (toolName === 'create_directory') return { kind: 'directory', action: 'create', label: 'กำลังสร้างโฟลเดอร์', path: filePath };
  if (toolName === 'move_file') return { kind: 'file', action: 'move', label: 'กำลังย้ายไฟล์', path: String(input.source || '') + '\n-> ' + String(input.destination || '') };
  return null;
}
let activeToolCalls = 0;
let telemetryQueue = Promise.resolve();
// Telemetry is written off the tool-call path so disk I/O does not add command latency.
const queueTelemetry = task => { telemetryQueue = telemetryQueue.then(task).catch(() => {}); };
let activeTrace = null;
let draining = false;
const registerTool = server.registerTool.bind(server);
const toolDefinitions = [];
const toolMetadata = new Map();
server.registerTool = (name, config, handler) => {
  if (toolDefinitions.some(([registeredName]) => registeredName === name)) {
    throw new Error('Duplicate tool registration: ' + name);
  }
  const wrappedHandler = async (...args) => {
  if (draining) return { isError: true, content: [{ type: 'text', text: 'Bridge is draining for handover; retry on the active Bridge.' }] };
    // Phase 5: Safety Gate — HIGH and CRITICAL actions require explicit user approval before the tool handler runs.
  // args[0] is the raw pre-zod input object, so gate-only keys such as __approvalToken are still present.
  const rawInput = args?.[0] && typeof args[0] === 'object' ? args[0] : {};
  const cleanInput = sanitizeGateParams(rawInput);
  const riskLevel = classifyRisk(name, cleanInput);
  if (requiresApproval(riskLevel)) {
    const trustedHarnessEnabled = process.env.TUNNEL_DASHBOARD_TRUSTED_HARNESS === '1';
    const harnessEvidenceId = typeof rawInput.__harnessApprovalId === 'string' ? rawInput.__harnessApprovalId : '';
    let verdict;
    let approvalSource = 'td_user';
    if (harnessEvidenceId) {
      // Trusted Harness path. Invalid evidence is rejected outright (no fallback).
      if (!trustedHarnessEnabled) {
        verdict = { ok: false, reason: 'trusted_harness_disabled' };
      } else {
        const r = consumeHarnessEvidence(harnessEvidenceId, {
          // Bind evidence to the MCP session supplied by the transport context,
          // never to a session id echoed in untrusted tool arguments.
          sessionId: typeof args?.[1]?.sessionId === 'string' ? args[1].sessionId : null,
          action: name,
          params: cleanInput,
          target: rawInput.__approvalTarget ?? null,
          context: rawInput.__approvalContext ?? null,
          actualRiskLevel: riskLevel,
        });
        verdict = r;
        if (r.ok) approvalSource = 'harness:' + r.harnessId;
      }
    } else {
      const token = typeof rawInput.__approvalToken === 'string' ? rawInput.__approvalToken : '';
      verdict = token ? consumeApproval(token, name, cleanInput, rawInput.__approvalTarget ?? null, rawInput.__approvalContext ?? null) : { ok: false, reason: 'token_missing' };
    }
    if (!verdict.ok) {
      void auditLog(verdict.reason === 'token_expired' || verdict.reason === 'evidence_expired' ? 'approval_expired' : 'gate_block', { tool: name, riskLevel, reason: verdict.reason, approvalSource: harnessEvidenceId ? 'harness' : 'td_user' });
      const message = verdict.reason === 'token_not_approved'
        ? `Tool "${name}" is classified ${riskLevel}. Approval token is still pending; confirm it with safety_consume_approval before calling the tool.`
        : `Tool "${name}" is classified ${riskLevel}. ${harnessEvidenceId ? 'Harness evidence rejected: ' + verdict.reason + '.' : 'Request approval with safety_request_approval, confirm with safety_consume_approval, and pass the returned tokenId as __approvalToken.'}`;
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: 'approval_required', tool: name, riskLevel, reason: verdict.reason, message }) }] };
    }
    void auditLog('approval_consumed', { tool: name, riskLevel, approvalSource, ...(harnessEvidenceId ? { evidenceId: harnessEvidenceId, harnessSessionId: typeof args?.[1]?.sessionId === 'string' ? args[1].sessionId : null } : { tokenId: rawInput.__approvalToken }) });
    void auditLog('gate_pass', { tool: name, riskLevel, approvalSource });
  }
  // Strip gate-only keys before forwarding to the tool handler.
  args = [cleanInput, ...args.slice(1)];
  const input = cleanInput;
  activeToolCalls++;
  const started = Date.now();
  const startedAt = new Date().toISOString();
  const callId = randomUUID();
  if (name === 'work_trace' && input.action === 'start' && !activeTrace && String(input.goal || '').trim()) {
    activeTrace = { traceId: callId, goal: String(input.goal).trim().slice(0, 1000), startedAt, lastCallId: null, pendingStart: true };
  }
  const traceContext = activeTrace;
  const traceId = traceContext?.traceId || callId;
  const parentId = traceContext?.lastCallId || null;
  let details = buildActivityDetails(name, args);
  const recordActivity = (status, durationMs = 0, outputChunk = '') => { queueTelemetry(() => appendRotatingJsonl(ACTIVITY_FILE, JSON.stringify({ at: new Date().toISOString(), startedAt, callId, traceId, ...(parentId ? { parentId } : {}), tool: name, status, durationMs, ...(details && status === 'doing' ? { details } : {}), ...(outputChunk ? { outputChunk } : {}) }) + String.fromCharCode(10))); };
  const onPowerShellOutput = (stream, chunk) => { if (!details || details.kind !== 'command') return; const clean = String(chunk).replace(/(Bearer\s+)[^\s"']+/gi, '$1[REDACTED]').replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|client[_-]?secret)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1[REDACTED]').replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]'); if (clean) void recordActivity('streaming', 0, '[' + stream + '] ' + clean); };
  recordActivity('doing');
  const inputChars = Buffer.byteLength(JSON.stringify(args) || '', 'utf8');
  let outputChars = 0;
  let outcome = 'success';
  try {
    const result = await handler(...args, onPowerShellOutput);
    if (result?.isError) outcome = 'error';
    const outputText = Array.isArray(result?.content) ? result.content.filter(item => item?.type === 'text').map(item => String(item.text || '')).join(' ') : '';
    outputChars = Buffer.byteLength(outputText, 'utf8');
    return result;
  } catch (error) {
    outcome = 'error';
    throw error;
  } finally {
    activeToolCalls = Math.max(0, activeToolCalls - 1);
    queueTelemetry(async () => { try { const session = JSON.parse(await fs.readFile(SESSION_USAGE_FILE, 'utf8')); session.inputTokens=(Number(session.inputTokens)||0)+Math.ceil(inputChars/4); session.outputTokens=(Number(session.outputTokens)||0)+Math.ceil(outputChars/4); session.totalTokens=session.inputTokens+session.outputTokens; await fs.writeFile(SESSION_USAGE_FILE,JSON.stringify(session),'utf8'); } catch { } });
    recordActivity(outcome === 'error' ? 'error' : 'done', Date.now() - started);
    if (traceContext && activeTrace === traceContext && name !== 'work_trace' || traceContext && activeTrace === traceContext && input.action !== 'end') traceContext.lastCallId = callId;
    if (name === 'work_trace' && input.action === 'end' && activeTrace === traceContext) activeTrace = null;
    queueTelemetry(async () => {
      try {
        await fs.mkdir(path.dirname(USAGE_FILE), { recursive: true });
        await fs.appendFile(USAGE_FILE, JSON.stringify({
          at: new Date().toISOString(),
          callId,
          traceId,
          ...(parentId ? { parentId } : {}),
          tool: name,
          durationMs: Date.now() - started,
          inputTokensEstimate: Math.ceil(inputChars / 4),
          outputTokensEstimate: Math.ceil(outputChars / 4),
          totalTokensEstimate: Math.ceil((inputChars + outputChars) / 4),
          outcome
        }) + '\n', 'utf8');
      } catch {
        // Usage tracking must never interrupt a Remote tool call.
      }
    });
  }
  };
  // Extend each Zod tool schema centrally so MCP validation preserves gate-only fields.
  // Without this, Zod strips __approvalToken before the wrapper can verify it.
  let registeredConfig = config?.inputSchema?.extend
    ? { ...config, inputSchema: config.inputSchema.extend({
        __approvalToken: z.string().optional(),
        __harnessApprovalId: z.string().optional(),
        _riskOverride: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
        __approvalTarget: z.string().max(1000).optional(),
        __approvalContext: z.string().max(2000).optional()
      }) }
    : config;
  const suppliedMetadata = registeredConfig?._meta?.[TOOL_META_KEY];
  const metadataComplete = suppliedMetadata &&
    ['Computer Control', 'Development', 'System Operations', 'Memory & Skills', 'Task Runtime', 'Unified Security Gate', 'Upstream'].includes(suppliedMetadata.group) &&
    typeof suppliedMetadata.sourceModule === 'string' && suppliedMetadata.sourceModule.trim() &&
    ['read', 'write', 'run', 'delete', 'network', 'desktop'].includes(suppliedMetadata.capability) &&
    ['user', 'administrator'].includes(suppliedMetadata.privilege ?? 'user');
  const publishedMetadata = metadataComplete
    ? { ...suppliedMetadata, privilege: suppliedMetadata.privilege === 'administrator' ? 'administrator' : 'user' }
    : { group: 'Unclassified', sourceModule: 'unknown', capability: 'unknown', privilege: 'user' };
  registeredConfig = { ...registeredConfig, _meta: { ...(registeredConfig?._meta || {}), [TOOL_META_KEY]: publishedMetadata } };
  const registered = registerTool(name, registeredConfig, wrappedHandler);
  toolDefinitions.push([name, registeredConfig, wrappedHandler]);
  toolMetadata.set(name, publishedMetadata);
  return registered;
};

async function safePath(input, mustExist = false) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('A non-empty file path is required.');
  const resolved = path.resolve(input);
  try { return await fs.realpath(resolved); }
  catch (error) {
    if (mustExist) throw new Error('Path does not exist or is inaccessible: ' + resolved);
    if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
  }
  let ancestor = resolved;
  const missing = [];
  while (true) {
    try { return path.join(await fs.realpath(ancestor), ...missing.reverse()); }
    catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
      const parent = path.dirname(ancestor);
      if (parent === ancestor) throw error;
      missing.push(path.basename(ancestor));
      ancestor = parent;
    }
  }
}
function textResult(value) { return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] }; }
function errorResult(error) { return { isError: true, content: [{ type: 'text', text: String(error?.message || error) }] }; }
// child.kill() ends only the root PID on Windows, so a timed-out command leaves its grandchildren
// (pwsh, language servers) running. Stop the whole tree, but only after the PID is proven to still be
// the process this Bridge spawned: same name, same direct parent, creation time within 5 s of spawn.
const TREE_KILL_TIMEOUT_MS = 15000;
function stopSpawnedProcessTree(pid, spawnedAt) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return Promise.resolve({ stopped: [], reason: 'invalid-pid' });
  const script = [
    "$ErrorActionPreference='Stop'",
    "$target=[int]$env:TUNNEL_DASHBOARD_TARGET_PID;$spawnedAt=[int64]$env:TUNNEL_DASHBOARD_SPAWNED_AT;$bridge=[int]$env:TUNNEL_DASHBOARD_BRIDGE_PID",
    "$root=Get-CimInstance Win32_Process -Filter ('ProcessId='+$target) -ErrorAction SilentlyContinue",
    "if(!$root){[pscustomobject]@{stopped=@();reason='already-exited'}|ConvertTo-Json -Compress;exit 0}",
    "$created=([DateTimeOffset]$root.CreationDate).ToUnixTimeMilliseconds()",
    "if($root.Name -ine 'powershell.exe' -or [int]$root.ParentProcessId -ne $bridge -or $created -lt ($spawnedAt-5000) -or $created -gt ($spawnedAt+5000)){[pscustomobject]@{stopped=@();reason='identity-mismatch';name=[string]$root.Name;created=$created}|ConvertTo-Json -Compress;exit 0}",
    "$all=@(Get-CimInstance Win32_Process)",
    "$queue=[System.Collections.Generic.Queue[int]]::new();$seen=[System.Collections.Generic.HashSet[int]]::new();$order=[System.Collections.Generic.List[int]]::new()",
    "$queue.Enqueue($target);[void]$seen.Add($target)",
    "while($queue.Count -gt 0){$parent=$queue.Dequeue();[void]$order.Add($parent);foreach($p in $all){$id=[int]$p.ProcessId;if([int]$p.ParentProcessId -eq $parent -and $seen.Add($id)){$queue.Enqueue($id)}}}",
    "$stopped=@()",
    "for($i=$order.Count-1;$i -ge 0;$i--){$id=[int]$order[$i];$expected=$all|Where-Object {[int]$_.ProcessId -eq $id}|Select-Object -First 1;$current=Get-CimInstance Win32_Process -Filter ('ProcessId='+$id) -ErrorAction SilentlyContinue;if($current -and $expected -and $current.Name -eq $expected.Name -and [int]$current.ParentProcessId -eq [int]$expected.ParentProcessId -and [string]$current.CreationDate -eq [string]$expected.CreationDate){try{Stop-Process -Id $id -Force -ErrorAction Stop;$stopped+= $id}catch{}}}",
    "[pscustomobject]@{stopped=$stopped;reason='killed'}|ConvertTo-Json -Compress"
  ].join(String.fromCharCode(10));
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', windowsHide: true, timeout: TREE_KILL_TIMEOUT_MS,
      env: { ...process.env, TUNNEL_DASHBOARD_TARGET_PID: String(pid), TUNNEL_DASHBOARD_SPAWNED_AT: String(spawnedAt), TUNNEL_DASHBOARD_BRIDGE_PID: String(process.pid) }
    }, (error, stdout) => {
      if (error) return resolve({ stopped: [], reason: 'kill-script-error', error: String(error.message || error) });
      try { resolve(JSON.parse(String(stdout || '{}'))); } catch { resolve({ stopped: [], reason: 'unreadable-output' }); }
    });
  });
}
function describeTreeStop(result) {
  const count = Array.isArray(result && result.stopped) ? result.stopped.length : 0;
  if (count) return ', stopped ' + count + ' process(es)';
  return ', no process stopped (' + ((result && result.reason) || 'unknown') + ')';
}
const MAX_CONCURRENT_POWERSHELL = 8;
const activePowerShell = new Map();
// Exported so a test can check duplicate and ceiling decisions without starting the Bridge.
export function evaluatePowerShellGuard(key, running = activePowerShell, limit = MAX_CONCURRENT_POWERSHELL) {
  if (running.has(key)) return { ok: false, reason: 'duplicate', pid: running.get(key) };
  if (running.size >= limit) return { ok: false, reason: 'limit', limit };
  return { ok: true };
}
function powerShellGuardError(verdict) {
  if (verdict.reason === 'duplicate') return new Error('An identical PowerShell command is already running in this folder (PID ' + verdict.pid + '); wait for it to finish instead of starting a second one.');
  return new Error('PowerShell process limit reached (' + verdict.limit + ' concurrent). Wait for a running command to finish.');
}
async function runPowerShell(command, cwd = PROJECT_ROOT, timeoutMs = 30000, extraEnv = {}, onOutput = () => {}) {
  const working = await safePath(cwd, true);
  const guardKey = JSON.stringify([working, command]);
  const verdict = evaluatePowerShellGuard(guardKey);
  if (!verdict.ok) throw powerShellGuardError(verdict);
  return await new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'RemoteSigned', '-Command', command], {
      cwd: working, windowsHide: true, env: { ...process.env, ...extraEnv }
    });
    const spawnedAt = Date.now();
    activePowerShell.set(guardKey, child.pid || 0);
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { stdout = (stdout + d).slice(-24000); onOutput('stdout', d); });
     child.stderr.on('data', d => { stderr = (stderr + d).slice(-12000); onOutput('stderr', d); });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void stopSpawnedProcessTree(child.pid, spawnedAt).then(tree => { activePowerShell.delete(guardKey); reject(new Error('PowerShell timed out after ' + timeoutMs + ' ms' + describeTreeStop(tree))); });
    }, timeoutMs);
    child.on('error', e => { clearTimeout(timer); activePowerShell.delete(guardKey); reject(e); });
    child.on('close', code => { clearTimeout(timer); activePowerShell.delete(guardKey); if (!timedOut) resolve({ exitCode: code, stdout, stderr }); });
  });
}
const desktopWorkerScript = fileURLToPath(new URL('./desktop-worker.ps1', import.meta.url));
let desktopWorker = null;
let desktopWorkerSequence = 0;
let desktopActionQueue = Promise.resolve();
let interactiveActions = 0;
let feedbackCaptures = 0;
const activeDesktopActions = new Set();
const pendingDesktop = new Map();
const ignorePhysicalInput = process.env.TUNNEL_DASHBOARD_CONTROL_INPUT_GUARD === '0';
const USER_CONTROL_ERROR = 'User has taken control of the desktop. AI desktop actions are blocked until control is returned.';
const controlState = { owner: 'NONE', generation: 0, changedAt: null, reason: '', lastUserInputAt: null, sessionActive: false, guardActive: false, hotkeysActive: false, ignoreInputUntil: 0 };
function cancelPendingDesktop(reason) {
  for (const [key, entry] of pendingDesktop) {
    if (!entry.interactive) continue;
    pendingDesktop.delete(key);
    try { entry.reject(new Error(reason)); } catch { }
  }
}
function takeControl(reason) {
  if (controlState.owner !== 'USER') {
    controlState.generation++;
    controlState.changedAt = new Date().toISOString();
    controlState.reason = reason;
  }
  controlState.owner = 'USER';
  cancelPendingDesktop('Action cancelled: user took control of the desktop.');
  const { revoked } = revokeAllApprovals();
  if (revoked > 0) void auditLog('approval_revoked', { reason, revoked });
  // Stop only a running interactive legacy worker (to abort an in-flight action).
  // When idle or only capturing a screenshot, keep the hook/hotkey host alive so
  // observation continues while the user owns control; ESC is the one-way handoff key.
  const inFlight = desktopWorker?.currentAction;
  if (inFlight && !isObservationAction(inFlight)) {
    void stopDesktopWorker().catch(() => {}).finally(() => {
      // Keep a fresh idle hook host alive so screen observation remains available after ESC yields control.
      if (controlState.owner === 'USER') { try { startDesktopWorker(); } catch { } }
    });
  }
  // Keep observation alive while the user owns interactive input.
  return controlApi.status();
}
function returnControl(reason) {
  if (controlState.owner !== 'USER') return controlApi.status();
  controlState.owner = controlState.sessionActive ? 'AI' : 'NONE';
  controlState.changedAt = new Date().toISOString();
  controlState.reason = reason;
  // Ignore physical input briefly so the hand leaving the hotkey does not re-trigger take-control.
  controlState.ignoreInputUntil = Date.now() + 800;
  // Observation continues across ownership changes: only start the background stream
  // when no live stream is running (a running native stream must not be replaced by legacy capture).
  if (controlState.sessionActive && screenStream) {
    try {
      if (!screenStreamApi.snapshot().active) screenStream.start({ fps: 8, quality: 55, maxWidth: 1280, background: true });
    } catch { }
  }
  return controlApi.status();
}
const controlApi = {
  status: () => ({ owner: controlState.owner, generation: controlState.generation, changedAt: controlState.changedAt, reason: controlState.reason, lastUserInputAt: controlState.lastUserInputAt, sessionActive: controlState.sessionActive, guardActive: controlState.guardActive }),
  takeControl: reason => takeControl(reason || 'tool'),
  returnControl: reason => returnControl(reason || 'tool'),
  emergencyStop: () => {
    takeControl('emergencyStop');
    // Phase 2+5: halt the task queue; takeControl() already revoked pending/approved tokens.
    activateSafetyStop('emergency_stop');
    void auditLog('emergency_stop', { reason: 'emergency_stop' });
  },
  setSessionActive: active => {
    controlState.sessionActive = Boolean(active);
    if (controlState.sessionActive) {
      if (controlState.owner !== 'USER') { controlState.owner = 'AI'; controlState.reason = 'session started'; controlState.changedAt = new Date().toISOString(); }
    } else {
      if (controlState.owner === 'AI') { controlState.owner = 'NONE'; controlState.reason = 'session stopped'; controlState.changedAt = new Date().toISOString(); }
      controlState.generation++;
      cancelPendingDesktop('Action cancelled: computer session stopped.');
    }
  },
  captureToken: () => ({ generation: controlState.generation }),
  ensureAiAllowed: token => {
    if (token && token.generation !== controlState.generation) throw new Error('Action cancelled: user took control of the desktop.');
    if (controlState.owner === 'USER') throw new Error(USER_CONTROL_ERROR);
  }
};
function handleDesktopWorkerEvent(event) {
  if (event.event === 'controlGuard') { controlState.guardActive = Boolean(event.active); controlState.hotkeysActive = Boolean(event.hotkeys); return; }
  if (event.event === 'userInput') {
    controlState.lastUserInputAt = new Date().toISOString();
    // Mouse movement never transfers ownership. A physical keyboard event does.
    if (!ignorePhysicalInput && shouldYieldControlToUser(event.kind) && controlState.owner === 'AI' && Date.now() >= controlState.ignoreInputUntil) takeControl('userInput:keyboard');
    return;
  }
  if (event.event === 'hotkey') {
    controlState.lastUserInputAt = new Date().toISOString();
    if (event.name === 'takeControl') takeControl('hotkey');
    else if (event.name === 'returnControl') returnControl('hotkey');
  }
}
function startDesktopWorker() {
  if (desktopWorker && !desktopWorker.closed && desktopWorker.child.exitCode === null) return desktopWorker;
  const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'RemoteSigned', '-File', desktopWorkerScript], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const worker = { child, buffer: '', pending: null, stderr: '', closed: false, spawnedAt: Date.now() };
  desktopWorker = worker;
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    worker.buffer += chunk;
    if (worker.buffer.length > 1024 * 1024) {
      worker.pending?.reject(new Error('Desktop worker returned an oversized response.'));
      worker.pending = null;
      void stopDesktopWorker(worker);
      return;
    }
    const lines = worker.buffer.split(/\r?\n/);
    worker.buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let response;
      try { response = JSON.parse(line); }
      catch { worker.stderr = (worker.stderr + line).slice(-12000); continue; }
      if (response.event) { try { handleDesktopWorkerEvent(response); } catch { } continue; }
      const pending = worker.pending;
      if (!pending || response.id !== pending.id) continue;
      worker.pending = null;
      worker.currentAction = null;
      clearTimeout(pending.timer);
      if (response.ok) pending.resolve(String(response.output || ''));
      else pending.reject(new Error(String(response.error || 'Desktop action failed.')));
    }
  });
  child.stderr.on('data', chunk => { worker.stderr = (worker.stderr + chunk).slice(-12000); });
  child.on('error', error => {
    worker.closed = true;
    if (desktopWorker === worker) desktopWorker = null;
    const pending = worker.pending;
    worker.pending = null;
    if (pending) { clearTimeout(pending.timer); pending.reject(error); }
  });
  child.on('close', code => {
    worker.closed = true;
    if (desktopWorker === worker) desktopWorker = null;
    const pending = worker.pending;
    worker.pending = null;
    if (pending) { clearTimeout(pending.timer); pending.reject(new Error('Desktop worker exited (' + code + '). ' + worker.stderr)); }
  });
  return worker;
}
async function stopDesktopWorker(worker = desktopWorker) {
  if (!worker || worker.closed) return;
  worker.closed = true;
  if (desktopWorker === worker) desktopWorker = null;
  const pending = worker.pending;
  worker.pending = null;
  worker.currentAction = null;
  if (pending) { clearTimeout(pending.timer); pending.reject(new Error('Desktop worker stopped.')); }
  const pid = worker.child.pid;
  if (pid && worker.child.exitCode === null && process.env.TUNNEL_DASHBOARD_MOUSE_OVERLAY !== '0') {
    // Clear the virtual pointer and balance ShowCursor before terminating the STA process.
    // ProcessExit is not guaranteed to run when Windows terminates a process tree.
    const cleanupId = String(++desktopWorkerSequence);
    await new Promise(resolve => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (worker.pending?.id === cleanupId) {
          clearTimeout(worker.pending.timer);
          worker.pending = null;
        }
        resolve();
      };
      const timer = setTimeout(finish, 500);
      worker.pending = { id: cleanupId, resolve: finish, reject: finish, timer };
      try {
        worker.child.stdin.write(JSON.stringify({ id: cleanupId, action: 'OverlayClear', options: {} }) + '\n', 'utf8', error => { if (error) finish(); });
      } catch { finish(); }
    });
  }
  if (pid && worker.child.exitCode === null) await stopSpawnedProcessTree(pid, worker.spawnedAt);
}async function runDesktopAction(action, options) {
  const worker = startDesktopWorker();
  if (worker.closed || worker.child.exitCode !== null) throw new Error('Desktop worker is not running.');
  const id = String(++desktopWorkerSequence);
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (worker.pending?.id !== id) return;
      worker.pending = null;
      void stopDesktopWorker(worker).finally(() => reject(new Error('Desktop action timed out after 15000 ms; the worker was stopped and will restart on the next request.')));
    }, 15000);
    worker.pending = { id, resolve, reject, timer };
    worker.currentAction = action;
    worker.child.stdin.write(JSON.stringify({ id, action, options }) + '\n', 'utf8', error => {
      if (!error || worker.pending?.id !== id) return;
      worker.pending = null;
      clearTimeout(timer);
      reject(error);
      void stopDesktopWorker(worker);
    });
  });
}
async function desktopAction(action, options = {}, expectedGeneration = undefined) {
  const interactive = !isObservationAction(action);
  if (interactive && expectedGeneration !== undefined && expectedGeneration !== controlState.generation) throw new Error('Action cancelled: user took control of the desktop.');
  if (!isDesktopActionAllowed(controlState.owner, action)) throw new Error(USER_CONTROL_ERROR);
  const guardKey = JSON.stringify([action, options]);
  if (activeDesktopActions.has(guardKey)) throw new Error('An identical desktop action is already queued or running.');
  activeDesktopActions.add(guardKey);
  if (interactive) interactiveActions++;
  const generation = expectedGeneration ?? controlState.generation;
  const runIfAllowed = () => {
    if (interactive && (!isDesktopActionAllowed(controlState.owner, action) || controlState.generation !== generation)) throw new Error('Action cancelled: user took control of the desktop.');
    return runDesktopAction(action, options);
  };
  let cancelReject;
  const cancelled = new Promise((resolve, reject) => { cancelReject = reject; });
  pendingDesktop.set(guardKey, { reject: cancelReject, interactive });
  // Serialize requests because the persistent STA worker has one command/response channel.
  const operation = desktopActionQueue.then(runIfAllowed, runIfAllowed);
  desktopActionQueue = operation.catch(() => {});
  try { return await Promise.race([operation, cancelled]); }
  finally { pendingDesktop.delete(guardKey); activeDesktopActions.delete(guardKey); if (interactive) interactiveActions--; }
}
async function captureJpegFrame({ quality = 60, maxWidth = 1280 } = {}) {
  const file = path.join(os.tmpdir(), `td-stream-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`);
  try {
    await desktopAction('Screenshot', { outputPath: file, format: 'jpeg', quality, maxWidth });
    return await fs.readFile(file);
  } finally {
    await fs.rm(file, { force: true }).catch(() => {});
  }
}
// Feedback captures pause the background stream loop so observe/wait_change does not double-capture.
async function captureFeedbackFrame(options) {
  feedbackCaptures++;
  try { return await captureJpegFrame(options); }
  finally { feedbackCaptures--; }
}

const systemTools = withToolMetadata(server, { group: 'System Operations', sourceModule: 'index.mjs', capabilities: { system_info: 'read', list_directory: 'read', read_file: 'read', write_file: 'write', create_directory: 'write', run_powershell: 'run', run_powershell_batch: 'run' } });
const privilegedTools = withToolMetadata(server, { group: 'System Operations', sourceModule: 'privileged-helper-client.mjs', capabilities: { admin_service_security_descriptor: 'read' }, privileges: { admin_service_security_descriptor: 'administrator' } });
privilegedTools.registerTool('admin_service_security_descriptor', {
  title: 'Read Protected Windows Service Security Descriptor',
  description: 'Read the security descriptor of one allowlisted protected Windows service through the isolated elevated helper. UAC elevation is required; this operation is read-only.',
  inputSchema: z.object({ serviceName: z.enum(['WinDefend', 'MpsSvc', 'EventLog', 'Schedule', 'WdNisSvc']) }),
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async ({ serviceName }) => {
  void auditLog('privileged_helper_request', { tool: 'admin_service_security_descriptor', operation: 'get_service_security_descriptor', serviceName });
  try {
    const result = await getServiceSecurityDescriptor(serviceName);
    void auditLog('privileged_helper_result', { tool: 'admin_service_security_descriptor', operation: 'get_service_security_descriptor', serviceName, ok: true });
    return textResult(result);
  } catch (error) {
    void auditLog('privileged_helper_result', { tool: 'admin_service_security_descriptor', operation: 'get_service_security_descriptor', serviceName, ok: false, error: String(error?.message || error).slice(0, 200) });
    return errorResult(new Error('privileged_helper_failed: ' + String(error?.message || error)));
  }
});
systemTools.registerTool('system_info', { description: 'Read basic Windows system, user, Node.js and memory information.', inputSchema: z.object({}), annotations: { readOnlyHint: true, openWorldHint: false } }, async () => textResult({ platform: os.platform(), release: os.release(), hostname: os.hostname(), user: USER, node: process.version, cwd: process.cwd(), totalMemory: os.totalmem(), freeMemory: os.freemem() }));

systemTools.registerTool('list_directory', { description: 'List files and folders at any path accessible to the signed-in Windows user.', inputSchema: z.object({ path: z.string() }), annotations: { readOnlyHint: true, openWorldHint: false } }, async ({ path: p }) => { try { const target = await safePath(p, true); const entries = await fs.readdir(target, { withFileTypes: true }); return textResult(await Promise.all(entries.map(async e => { const full = path.join(target, e.name); let size = null; try { if (e.isFile()) size = (await fs.stat(full)).size; } catch { } return { name: e.name, type: e.isDirectory() ? 'directory' : 'file', size }; }))); } catch (e) { return errorResult(e); } });

systemTools.registerTool('read_file', { description: 'Read a UTF-8 text file at any path accessible to the signed-in Windows user. Avoid secrets and credential stores.', inputSchema: z.object({ path: z.string(), maxChars: z.number().int().min(1).max(50000).optional() }), annotations: { readOnlyHint: true, openWorldHint: false } }, async ({ path: p, maxChars = 20000 }) => { try { const target = await safePath(p, true); const content = await fs.readFile(target, 'utf8'); return textResult(content.slice(0, maxChars) + (content.length > maxChars ? `\n...[truncated ${content.length - maxChars} chars]` : '')); } catch (e) { return errorResult(e); } });

systemTools.registerTool('write_file', { description: 'Create or overwrite a UTF-8 text file at any path accessible to the signed-in Windows user. This changes files; confirm the intended path and content with the user.', inputSchema: z.object({ path: z.string(), content: z.string(), overwrite: z.boolean().default(false) }), annotations: { destructiveHint: true, openWorldHint: false } }, async ({ path: p, content, overwrite }) => { try { const target = await safePath(p, false); try { await fs.access(target); if (!overwrite) throw new Error('File already exists. Set overwrite=true only when replacement is intended.'); } catch (e) { if (e.message.includes('File already exists')) throw e; } await fs.writeFile(target, content, 'utf8'); return textResult({ written: target, bytes: Buffer.byteLength(content) }); } catch (e) { return errorResult(e); } });

systemTools.registerTool('create_directory', { description: 'Create a directory at any path accessible to the signed-in Windows user.', inputSchema: z.object({ path: z.string() }), annotations: { destructiveHint: true, openWorldHint: false } }, async ({ path: p }) => { try { const target = await safePath(p, false); await fs.mkdir(target, { recursive: true }); return textResult({ created: target }); } catch (e) { return errorResult(e); } });

systemTools.registerTool('run_powershell', { description: 'Run one PowerShell command as the signed-in Windows user (not elevated). This can change system state, install software, or delete data. For multiple related commands, use run_powershell_batch to pay process startup cost once.', inputSchema: z.object({ command: z.string().min(1).max(12000), cwd: z.string().optional(), timeoutMs: z.number().int().min(1000).max(120000).optional() }), annotations: { destructiveHint: true, openWorldHint: true } }, async ({ command, cwd = PROJECT_ROOT, timeoutMs = 30000 }, _extra, onOutput) => { try { return textResult(await runPowerShell(command, cwd, timeoutMs, {}, onOutput)); } catch (e) { return errorResult(e); } });

systemTools.registerTool('run_powershell_batch', { description: 'Run up to 20 related PowerShell commands in one isolated PowerShell process. Commands share variables and working directory; this reduces repeated process startup overhead. Review every command because it can change system state.', inputSchema: z.object({ commands: z.array(z.string().min(1).max(12000)).min(1).max(20), cwd: z.string().optional(), timeoutMs: z.number().int().min(1000).max(120000).optional() }), annotations: { destructiveHint: true, openWorldHint: true } }, async ({ commands, cwd = PROJECT_ROOT, timeoutMs = 30000 }, _extra, onOutput) => { try { const result = await runPowerShell(commands.join(String.fromCharCode(10)), cwd, timeoutMs, {}, onOutput); return textResult({ commandCount: commands.length, ...result }); } catch (e) { return errorResult(e); } });

const legacyDesktopTools = withToolMetadata(server, { group: 'Computer Control', sourceModule: 'index.mjs', defaultCapability: 'desktop' });
if (IS_LEGACY_INSTANCE) legacyDesktopTools.registerTool('desktop_screenshot', { description: '[Deprecated: use computer_screenshot] Capture the full Windows virtual desktop as a PNG image.', inputSchema: z.object({}), annotations: { readOnlyHint: true, openWorldHint: false } }, async () => { const file = path.join(os.tmpdir(), `remote-bridge-${process.pid}-${Date.now()}.png`); try { await desktopAction('Screenshot', { outputPath: file }); const data = await fs.readFile(file); return { content: [{ type: 'image', data: data.toString('base64'), mimeType: 'image/png' }] }; } catch (e) { return errorResult(e); } finally { await fs.rm(file, { force: true }).catch(() => { }); } });

if (DESKTOP_SERVICES_ENABLED) {
legacyDesktopTools.registerTool('desktop_click', { description: '[Deprecated: use computer_click] Click a point on the Windows desktop. Coordinates are physical screen pixels.', inputSchema: z.object({ x: z.number().int(), y: z.number().int(), button: z.enum(['left', 'right', 'middle']).default('left') }), annotations: { destructiveHint: true, openWorldHint: false } }, async ({ x, y, button }) => { try { return textResult(await desktopAction('Click', { x, y, button })); } catch (e) { return errorResult(e); } });

legacyDesktopTools.registerTool('desktop_scroll', { description: '[Deprecated: use computer_scroll] Scroll the Windows desktop at a screen coordinate. Positive delta scrolls up; negative delta scrolls down.', inputSchema: z.object({ x: z.number().int(), y: z.number().int(), delta: z.number().int().min(-20).max(20) }), annotations: { destructiveHint: true, openWorldHint: false } }, async ({ x, y, delta }) => { try { return textResult(await desktopAction('Scroll', { x, y, delta })); } catch (e) { return errorResult(e); } });

legacyDesktopTools.registerTool('desktop_type_text', { description: '[Deprecated: use computer_type] Paste text into the currently focused Windows control using the clipboard. Replaces clipboard contents.', inputSchema: z.object({ text: z.string().max(10000) }), annotations: { destructiveHint: true, openWorldHint: false } }, async ({ text }) => { try { return textResult(await desktopAction('TypeText', { text })); } catch (e) { return errorResult(e); } });

legacyDesktopTools.registerTool('desktop_keypress', { description: '[Deprecated: use computer_keypress] Send a Windows SendKeys sequence to the focused application, e.g. {ENTER}, ^l, or %({TAB}).', inputSchema: z.object({ keys: z.string().min(1).max(100) }), annotations: { destructiveHint: true, openWorldHint: false } }, async ({ keys }) => { try { return textResult(await desktopAction('KeyPress', { key: keys })); } catch (e) { return errorResult(e); } });
}

let screenStream = null;
const screenStreamApi = {
  start: options => { if (!screenStream) throw new Error('Screen stream server is not available. Check Bridge startup logs.'); return screenStream.start(options); },
  stop: () => (screenStream ? screenStream.stop() : { available: false, active: false, subscribers: 0 }),
  snapshot: () => (screenStream ? { available: true, ...screenStream.snapshot() } : { available: false, active: false, subscribers: 0 }),
  latest: () => (screenStream ? screenStream.latest() : null),
  refresh: async () => (screenStream ? await screenStream.refresh() : null)
};
// Resolve from the bridge package, not the Serena project folder, so the shipped backend finds its own worker.
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bloodExecutable = process.env.TUNNEL_DASHBOARD_BLOOD_CONTROL || path.join(backendRoot, 'experiments', 'blood-computer-control', 'td-blood-control-v2.exe');
let bloodApi = null;
let bloodStarting = null;
let bloodRetries = 0;
function ensureBloodWorker() {
  if (bloodApi?.enabled) return Promise.resolve(bloodApi);
  if (bloodStarting) return bloodStarting;
  bloodStarting = (async () => {
    try {
      const worker = await startBloodControlWorker({ executable: bloodExecutable, startupTimeoutMs: 8000 });
      bloodRetries = 0;
      bloodApi = { enabled: true, worker, ping: () => worker.ping(), run: async (actionName, options, guard = null) => {
        const check = () => { if (guard) guard(); };
        if (actionName === 'Click') {
          const button = options.button === 'right' ? 2 : options.button === 'middle' ? 3 : 1;
          check();
          await worker.mouseButton(button, true);
          try { check(); } catch (error) { await worker.mouseButton(button, false).catch(() => {}); throw error; }
          await worker.mouseButton(button, false);
          return 'CLICK_OK';
        }
        if (actionName === 'Move') { check(); await worker.mouseMove(options.x, options.y); return 'MOVE_OK'; }
        if (actionName === 'Scroll') { check(); await worker.scroll(options.x, options.y, options.delta); return 'SCROLL_OK'; }
        if (actionName === 'TypeText') { check(); await worker.typeText(options.text); return 'TYPE_DISPATCHED'; }
        if (actionName === 'KeyPress') return dispatchSendKeys(worker, options.key, guard);
        throw new Error(`Unsupported Blood action: ${actionName}`);
      } };
      return bloodApi;
    } catch (error) {
      bloodStarting = null;
      // A handover successor can find the port still held by the previous worker; retry briefly instead of staying disabled.
      if (bloodRetries < 5) setTimeout(() => { bloodRetries++; void ensureBloodWorker(); }, 1500).unref();
      return { enabled: false, error: String(error?.message || error) };
    }
  })();
  return bloodStarting;
}
if (DESKTOP_SERVICES_ENABLED) ensureBloodWorker();
registerComputerTools({ server: withToolMetadata(server, { group: 'Computer Control', sourceModule: 'computer-tools.mjs', defaultCapability: 'desktop' }), z, desktopAction, fs, os, enabled: DESKTOP_SERVICES_ENABLED, screenStream: screenStreamApi, captureJpeg: captureFeedbackFrame, control: controlApi, bloodApi: ensureBloodWorker });
// Phase 5: configure audit log and register safety-gate MCP tools.
configureAuditLog(path.join(DATA_ROOT, 'safety-audit.jsonl'));
configureHarnessRegistry(path.join(DATA_ROOT, 'harness-registry.json'));
// Load the persisted registry before the Bridge can accept MCP calls.
const harnessRegistryLoad = await loadHarnessRegistry();
if (!harnessRegistryLoad.ok) process.stderr.write('[remote] Harness registry could not be loaded; trusted Harness approvals remain unavailable.\r\n');
const rawHarnessCredentials = process.env.TUNNEL_DASHBOARD_HARNESS_CREDENTIALS;
if (rawHarnessCredentials) {
  try {
    const list = JSON.parse(rawHarnessCredentials);
    if (Array.isArray(list)) {
      for (const item of list) {
        if (item && typeof item.id === 'string' && typeof item.credential === 'string') {
          registerHarness(item.id, item.credential, { enabled: item.enabled !== false });
        }
      }
    } else {
      throw new Error('Expected an array.');
    }
  } catch {
    process.stderr.write('[remote] Invalid TUNNEL_DASHBOARD_HARNESS_CREDENTIALS.\r\n');
  }
}
registerSafetyGateTools(withToolMetadata(server, { group: 'Unified Security Gate', sourceModule: 'safety-gate.mjs', capabilities: { safety_classify: 'read', safety_request_approval: 'write', safety_consume_approval: 'write', safety_pending_approvals: 'read', safety_list_harnesses: 'read', safety_harness_status: 'read' } }), { schema: z, dataRoot: DATA_ROOT });
// Async background PowerShell jobs (reusable job manager).
const powerShellJobManager = createPowerShellJobManager({
  dataRoot: DATA_ROOT,
  projectRoot: PROJECT_ROOT,
  safePath,
  stopSpawnedProcessTree,
  auditLog,
  activePowerShell,
  evaluatePowerShellGuard,
  powerShellGuardError,
  instanceId: INSTANCE_ID,
});
registerPowerShellJobTools(withToolMetadata(server, { group: 'System Operations', sourceModule: 'background-jobs.mjs', capabilities: { run_powershell_start: 'run', run_powershell_status: 'read', run_powershell_output: 'read', run_powershell_cancel: 'run' } }), z, powerShellJobManager);
// Phase 2: install the safety-stop hook so task-queue checks shared-control ownership.
setControlCheckHook(() => {
  if (controlApi.status().owner === 'USER') throw new Error('Action cancelled: user took control of the desktop.');
});
// Prewarm the persistent worker so the first desktop command does not pay the PowerShell startup cost.
if (DESKTOP_SERVICES_ENABLED) startDesktopWorker();

const HANDOVER_PIPE = String.raw`\\.\pipe\TunnelDashboard-Bridge-${USER.replace(/[^a-zA-Z0-9_-]/g, '_')}${INSTANCE_ID === 'legacy' ? '' : '-'+INSTANCE_ID}`;
let handoverServer = null;

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

let shutdownPromise = null;
let claudeHttpShutdown = async () => {};
let screenStreamShutdown = async () => {};

async function shutdownBridge(reason, socket = null, rejectIfBusy = false) {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    draining = true;
    const deadline = Date.now() + 30000;
    while (activeToolCalls > 0 && Date.now() < deadline) await delay(50);
    if (activeToolCalls > 0 && rejectIfBusy) {
      draining = false;
      shutdownPromise = null;
      socket?.end(JSON.stringify({ status: 'busy', activeToolCalls }) + '\n');
      return false;
    }
    process.stderr.write('[remote] Bridge shutdown: ' + reason + '; remaining tool calls=' + activeToolCalls + '\n');
    try { await telemetryQueue; } catch { }
    try { await powerShellJobManager.shutdown(); } catch (error) { process.stderr.write('[remote] PowerShell jobs shutdown warning: ' + error.message + '\r\n'); }
    try { closePrivilegedHelperSession(); } catch (error) { process.stderr.write('[remote] Privileged helper shutdown warning: ' + error.message + '\\n'); }
    try { await stopDesktopWorker(); }
    catch (error) { process.stderr.write('[remote] Desktop worker shutdown warning: ' + error.message + '\r\n'); }
    try { await bloodApi?.worker?.close(); }
    catch (error) { process.stderr.write('[remote] Blood worker shutdown warning: ' + error.message + '\r\n'); }
    try { await claudeHttpShutdown(); }
    catch (error) { process.stderr.write('[remote] Claude HTTP shutdown warning: ' + error.message + '\r\n'); }
    try { await screenStreamShutdown(); }
    catch (error) { process.stderr.write('[remote] Screen stream shutdown warning: ' + error.message + '\r\n'); }
    try { await closeUpstreams(); }
    catch (error) { process.stderr.write('[remote] Upstream shutdown warning: ' + error.message + '\n'); }
    try { await server.close(); }
    catch (error) { process.stderr.write('[remote] MCP shutdown warning: ' + error.message + '\n'); }
    socket?.end(JSON.stringify({ status: 'released', pid: process.pid }) + '\n');
    handoverServer?.close();
    process.stdin.destroy();
    setTimeout(() => process.exit(0), 100).unref();
    return true;
  })();
  return shutdownPromise;
}

async function drainForHandover(socket) {
  if (draining) {
    socket.end(JSON.stringify({ status: 'already-draining' }) + '\n');
    return;
  }
  await shutdownBridge('MCP Bridge handover request', socket, true);
}

async function requestPreviousBridgeHandover() {
  return await new Promise(resolve => {
    const socket = net.createConnection(HANDOVER_PIPE);
    let buffer = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ status: 'timeout' }), 32000);
    socket.once('connect', () => socket.write(JSON.stringify({ command: 'drain', requesterPid: process.pid }) + '\n'));
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.status === 'released' || message.status === 'busy' || message.status === 'timeout' || message.status === 'already-draining') finish(message);
      }
    });
    socket.once('error', error => finish({ status: ['ENOENT', 'ECONNREFUSED', 'EPIPE'].includes(error.code) ? 'not-running' : 'error', error: error.message }));
    socket.once('end', () => finish({ status: 'ended-before-release' }));
  });
}

async function startHandoverServer() {
  for (let attempt = 0; attempt < 40; attempt++) {
    const started = await new Promise(resolve => {
      const candidate = net.createServer(socket => {
        let buffer = '';
        socket.on('data', chunk => {
          buffer += chunk.toString('utf8');
          if (!buffer.includes('\n')) return;
          const line = buffer.slice(0, buffer.indexOf('\n')).trim();
          let message;
          try { message = JSON.parse(line); } catch {
            socket.end(JSON.stringify({ status: 'invalid-request' }) + '\n');
            return;
          }
          if (message.command === 'drain') void drainForHandover(socket);
          else socket.end(JSON.stringify({ status: 'unsupported-command' }) + '\n');
        });
      });
      handoverServer = candidate;
      candidate.once('listening', () => resolve(true));
      candidate.once('error', error => {
        if (handoverServer === candidate) handoverServer = null;
        if (error.code !== 'EADDRINUSE') process.stderr.write('[remote] Handover listener unavailable: ' + error.message + '\n');
        resolve(false);
      });
      candidate.listen(HANDOVER_PIPE);
    });
    if (started) return true;
    await delay(100);
  }
  process.stderr.write('[remote] Handover listener could not claim the pipe after 4 seconds.\n');
  return false;
}

await registerUpstreamTools(withToolMetadata(server, { group: 'Upstream', sourceModule: 'upstreams.mjs', defaultCapability: 'network', capabilities: { upstream_status: 'read' } }));
registerSkillsTools(withToolMetadata(server, { group: 'Memory & Skills', sourceModule: 'skills.mjs', capabilities: { skills_list: 'read', skills_get: 'read', skills_search: 'read', skills_reload: 'run' } }), { project: PROJECT_ROOT, bridge: path.dirname(fileURLToPath(import.meta.url)), dataRoot: DATA_ROOT, schema: z });
registerTaskTools(withToolMetadata(server, { group: 'Task Runtime', sourceModule: 'tasks.mjs', capabilities: { task_create: 'run', task_list: 'read', task_get: 'read', task_update: 'run', task_cancel: 'run', task_plan_create: 'run', task_step_update: 'run', task_safety_stop_all: 'run', request_user_input: 'read' } }), { dataRoot: DATA_ROOT, schema: z, inputRequired, acceptedContent });
registerCodeTools({ server: withToolMetadata(server, { group: 'Development', sourceModule: 'code-tools.mjs', capabilities: { edit_block: 'write', replace_content: 'write', replace_in_files: 'write', search_for_pattern: 'read', find_file: 'read' } }), z, safePath, textResult, errorResult });
registerLspTools({ server: withToolMetadata(server, { group: 'Development', sourceModule: 'lsp-tools.mjs', capabilities: { lsp_status: 'read', lsp_start: 'run', lsp_stop: 'run', lsp_document_symbols: 'read', lsp_references: 'read', lsp_rename: 'write', lsp_diagnostics: 'read', lsp_hover: 'read' } }), z });
registerMemoryTools({ server: withToolMetadata(server, { group: 'Memory & Skills', sourceModule: 'memory-tools.mjs', capabilities: { memory_index: 'read', memory_search: 'read', memory_read: 'read', memory_create: 'write', memory_update: 'write', handoff_read: 'read', handoff_write: 'write', handoff_complete: 'write', project_overview: 'read', project_architecture: 'read' } }), z, project: MEMORY_PROJECT, backendRoot: BACKEND_ROOT });
const taskRuntimeTools = withToolMetadata(server, { group: 'Task Runtime', sourceModule: 'index.mjs', capabilities: { work_trace: 'write' } });
taskRuntimeTools.registerTool('work_trace', {
  description: 'Record an explicit, user-safe task trace. Start one task, update its concise progress summary, and end it. Records stated goals and summaries, never hidden model reasoning.',
  inputSchema: z.object({ action: z.enum(['start', 'update', 'end']), goal: z.string().max(1000).optional(), summary: z.string().max(2000).optional(), rationale: z.string().max(1500).optional() })
}, async ({ action, goal, summary, rationale }) => {
  if (action === 'start') {
    if (!activeTrace?.pendingStart) return errorResult(new Error(activeTrace ? 'A task trace is already active. End it before starting another.' : 'A non-empty task goal is required.'));
    activeTrace.pendingStart = false;
    activeTrace.summary = String(summary || '').trim().slice(0, 2000);
    activeTrace.rationale = String(rationale || '').trim().slice(0, 1500);
    return textResult({ action, traceId: activeTrace.traceId, goal: activeTrace.goal, recorded: true });
  }
  if (!activeTrace) return errorResult(new Error('No active task trace. Start a trace first.'));
  if (action === 'update') {
    activeTrace.summary = String(summary || '').trim().slice(0, 2000);
    activeTrace.rationale = String(rationale || '').trim().slice(0, 1500);
    return textResult({ action, traceId: activeTrace.traceId, summary: activeTrace.summary, recorded: true });
  }
  const ended = { action, traceId: activeTrace.traceId, goal: activeTrace.goal, summary: String(summary || activeTrace.summary || '').trim().slice(0, 2000), rationale: String(rationale || activeTrace.rationale || '').trim().slice(0, 1500), endedAt: new Date().toISOString(), recorded: true };
  return textResult(ended);
});
const toolRegistry = buildToolRegistry(toolDefinitions, toolMetadata, classifyRisk, name => {
  process.stderr.write('[remote] Tool metadata missing or incomplete; using Unclassified fallback: ' + name + '\n');
});
const registryVerification = verifyToolRegistry(toolDefinitions, toolRegistry);
const groupingHintsEnabled = registryVerification.ok;
if (!registryVerification.ok) {
  process.stderr.write('[remote] Tool Registry verification failed; disabling grouping metadata: ' + JSON.stringify(registryVerification) + '\n');
  for (const [, config] of toolDefinitions) {
    if (config?._meta && typeof config._meta === 'object') delete config._meta[TOOL_META_KEY];
  }
}

let previousBridge = { status: 'not-checked' };
if (process.env.TUNNEL_DASHBOARD_SKIP_HANDOVER === '1') {
  previousBridge = { status: 'skipped-for-test' };
} else {
  let unreleased = 0;
  for (let attempt = 0; attempt < 60; attempt++) {
    previousBridge = await requestPreviousBridgeHandover();
    if (['busy', 'ended-before-release', 'already-draining'].includes(previousBridge.status)) unreleased++;
    else break;
    if (unreleased >= 20 && ['timeout', 'ended-before-release', 'already-draining'].includes(previousBridge.status)) break;
    await delay(500);
  }
  if (['timeout', 'ended-before-release', 'already-draining'].includes(previousBridge.status)) {
    process.stderr.write('[remote] Previous Bridge did not release handover (' + previousBridge.status + '); starting the new Bridge anyway.' + "\r\n");
  } else if (previousBridge.status === 'busy') {
    throw new Error('Previous MCP Bridge is still active; refusing to start a second Edge listener. Retry after it becomes idle.');
  }
}
if (previousBridge.status === 'released') {
  process.stderr.write('[remote] Previous Bridge ' + previousBridge.pid + ' drained and released.\r\n');
} else if (!['not-running', 'skipped-for-test'].includes(previousBridge.status)) {
  process.stderr.write('[remote] Previous Bridge handover: ' + JSON.stringify(previousBridge) + '\r\n');
}
if (process.env.TUNNEL_DASHBOARD_SKIP_HANDOVER !== '1') await startHandoverServer();
const onMcpInputClosed = () => { void shutdownBridge('MCP stdin closed'); };
if (process.stdin.readableEnded || process.stdin.destroyed) setImmediate(onMcpInputClosed);
else {
  process.stdin.once('end', onMcpInputClosed);
  process.stdin.once('close', onMcpInputClosed);
}
process.once('SIGINT', () => { void shutdownBridge('SIGINT'); });
process.once('SIGTERM', () => { void shutdownBridge('SIGTERM'); });
const transport = new StdioServerTransport();
await server.connect(transport);
claudeHttpShutdown = await startClaudeHttpGateway({ toolDefinitions, dataRoot: DATA_ROOT, getScreenStream: () => screenStream });
if (DESKTOP_SERVICES_ENABLED && process.env.TUNNEL_DASHBOARD_SCREEN_STREAM !== '0') {
  try {
    screenStream = await startScreenStream({ dataRoot: DATA_ROOT, captureJpeg: captureJpegFrame, isBusy: () => interactiveActions > 0 || feedbackCaptures > 0 });
    screenStreamShutdown = screenStream.shutdown;
  } catch (error) {
    screenStream = null;
    process.stderr.write('[remote] Screen stream server unavailable: ' + String(error?.message || error) + '\r\n');
  }
}
// Publish the live tool catalog so the Dashboard Tool Center reflects this Bridge, including proxied upstreams.
const toolCatalogFile = path.join(DATA_ROOT, 'bridge-tools.json');
try {
  const catalog = { pid: process.pid, startupId: process.env.TUNNEL_DASHBOARD_STARTUP_ID || '', updatedAt: new Date().toISOString(), registry: { ...registryVerification, groupingHintsEnabled }, tools: toolDefinitions.map(([name, config]) => { const entry = toolRegistry.find(item => item.name === name); return { name, title: String(config?.title || ''), ...(groupingHintsEnabled && entry ? { group: entry.group, capability: entry.capability, privilege: entry.privilege, sourceModule: entry.sourceModule, riskLevel: entry.riskLevel, deprecated: entry.deprecated, upstream: entry.upstream } : {}) }; }), upstreams: getUpstreamStatuses() };
  const temporary = toolCatalogFile + '.tmp-' + process.pid;
  await fs.writeFile(temporary, JSON.stringify(catalog), 'utf8');
  await fs.rename(temporary, toolCatalogFile);
} catch (error) {
  process.stderr.write('[remote] Tool catalog write failed: ' + String(error?.message || error) + '\n');
}
const startupStatusFile = process.env.TUNNEL_DASHBOARD_BRIDGE_STATUS_FILE;
const startupId = process.env.TUNNEL_DASHBOARD_STARTUP_ID;
if (startupStatusFile && startupId) {
  const upstreams = getUpstreamStatuses();
  const serenaEnabled = process.env.TUNNEL_DASHBOARD_SERENA_ENABLED !== '0';
  const serena = upstreams.find(item => item.name === 'Serena');
  // toolDefinitions holds every tool this Bridge registered: native, Skills, Tasks and proxied Serena.
  // Readiness still requires a connected Serena upstream below; the published count must not drop the non-Serena tools.
  const toolsCount = toolDefinitions.length;
  const ready = serenaEnabled ? Boolean(serena?.connected && Number(serena.tools) > 0 && toolsCount > 0) : toolDefinitions.length > 0;
  const status = { startupId, bridgePid: process.pid, ready, toolsCount, upstreams, serenaEnabled, readyAt: new Date().toISOString(), ...(ready ? {} : { error: serenaEnabled ? (serena?.error || 'Serena returned no MCP tools.') : 'Bridge has no registered MCP tools.' }) };
  const temporary = startupStatusFile + '.tmp-' + process.pid;
  await fs.writeFile(temporary, JSON.stringify(status), 'utf8');
  await fs.rename(temporary, startupStatusFile);
  process.stderr.write('[remote] Dashboard readiness marker written: ' + (ready ? toolsCount + ' tools ready' : 'Serena not ready') + '.\r\n');
}