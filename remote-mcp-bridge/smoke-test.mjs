import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const root = path.dirname(fileURLToPath(import.meta.url));
const workspace = path.join(root, 'workspace');
const desktopWorkerSource = await fs.readFile(path.join(root, 'desktop-worker.ps1'), 'utf8');
if (!desktopWorkerSource.includes('[Console]::InputEncoding = $utf8NoBom') || !desktopWorkerSource.includes('[Console]::OutputEncoding = $utf8NoBom')) throw new Error('Desktop worker must explicitly use UTF-8 for redirected JSON Lines stdin/stdout.');
if (!desktopWorkerSource.includes('public static bool IsForegroundProcess(uint processId)') || !desktopWorkerSource.includes('if (-not [RemoteBridgeNative]::IsForegroundProcess([uint32]$target.Id))')) throw new Error('Desktop focus must verify the actual foreground process after requesting activation.');
if (!desktopWorkerSource.includes('public static extern bool IsZoomed(IntPtr hWnd);') || !desktopWorkerSource.includes('ShowWindowAsync(hWnd, 3);') || !desktopWorkerSource.includes('if (-not [RemoteBridgeNative]::IsZoomed($target.MainWindowHandle))')) throw new Error('Desktop focus must maximize and verify the target window.');
if (!desktopWorkerSource.includes('public static bool SendKeyChord(ushort[] virtualKeys)') || !desktopWorkerSource.includes("$output = 'KEY_OK_NATIVE'")) throw new Error('Common Ctrl+letter and named keypresses must use native SendInput dispatch.');
const externalWorkspace = path.join(os.tmpdir(), 'remote-bridge-access-test-' + process.pid);
const sample = path.join(externalWorkspace, 'mcp-smoke-test.txt');
const smokePort = 39473 + (process.pid % 500);
const smokeScreenToken = 'smoke-test-screen-token-0123456789abcdef';
const bridgeEnv = { ...process.env, TUNNEL_DASHBOARD_DATA_DIR: path.join(os.tmpdir(), 'remote-bridge-smoke-data-' + process.pid), TUNNEL_DASHBOARD_BRIDGE_STATUS_FILE: '', TUNNEL_DASHBOARD_STARTUP_ID: '', TUNNEL_DASHBOARD_SKIP_HANDOVER: '1', TUNNEL_DASHBOARD_SKIP_EDGE_LISTENER: '1', TUNNEL_DASHBOARD_CLAUDE_HTTP: '0', TUNNEL_DASHBOARD_SCREEN_STREAM_PORT: String(smokePort), TUNNEL_DASHBOARD_SCREEN_TOKEN: smokeScreenToken, TUNNEL_DASHBOARD_CONTROL_INPUT_GUARD: '1', TUNNEL_DASHBOARD_NATIVE_CAPTURE: '0' };
delete bridgeEnv.TUNNEL_DASHBOARD_ENABLE_DESKTOP_CONTROL;
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'index.mjs')], cwd: root, env: bridgeEnv });
const client = new Client({ name: 'remote-bridge-smoke-test', version: '1.0.0' });
try {
  await fs.mkdir(workspace, { recursive: true });
  await client.connect(transport);
  const tools = await client.listTools();
  const metadataByName = new Map();
  for (const tool of tools.tools) {
    const metadata = tool._meta?.['com.td.tool'];
    if (!metadata || !metadata.group || !metadata.sourceModule || !metadata.capability) {
      throw new Error('Tool is missing MCP discovery metadata: ' + tool.name);
    }
    if (metadata.capability === 'unknown' || metadata.group === 'Unclassified') {
      throw new Error('Registered tool has incomplete explicit metadata: ' + tool.name + ' ' + JSON.stringify(metadata));
    }
    metadataByName.set(tool.name, metadata);
  }
  const catalogPath = path.join(bridgeEnv.TUNNEL_DASHBOARD_DATA_DIR, 'bridge-tools.json');
  let catalog;
  for (let attempt = 0; attempt < 60; attempt++) {
    try { catalog = JSON.parse(await fs.readFile(catalogPath, 'utf8')); break; }
    catch (error) { if (error.code !== 'ENOENT') throw error; await new Promise(resolve => setTimeout(resolve, 50)); }
  }
  if (!catalog) throw new Error('Bridge tool catalog was not published.');
  if (catalog.registry?.groupingHintsEnabled !== true || catalog.registry.registryCount !== tools.tools.length) {
    throw new Error('Tool Registry does not match tools/list: ' + JSON.stringify(catalog.registry));
  }
  for (const item of catalog.tools) {
    const metadata = metadataByName.get(item.name);
    if (!metadata || item.group !== metadata.group || item.capability !== metadata.capability || item.sourceModule !== metadata.sourceModule) {
      throw new Error('Dashboard catalog metadata differs from MCP tools/list for ' + item.name);
    }
  }
  console.log('TOOL_METADATA', 'PASS', tools.tools.length, 'tools');
  console.log('TOOLS', tools.tools.map(t => t.name).join(', '));
  if (tools.tools.some(tool => tool.name.startsWith('browser_'))) throw new Error('Legacy Ghost Browser tools must not be registered.');
  const expectedComputerTools = ['computer_start','computer_stop','computer_status','computer_screenshot','computer_screen_info','computer_accessibility_tree','computer_get_windows','computer_focus','computer_click','computer_move','computer_scroll','computer_type','computer_keypress','computer_drag','computer_monitor','computer_stream_start','computer_stream_stop','computer_stream_status','computer_observe','computer_wait_change','computer_feedback_status','computer_control_status','computer_take_control','computer_return_control','computer_emergency_stop','computer_sequence','computer_latest_frame'];
  for (const name of expectedComputerTools) if (!tools.tools.some(tool => tool.name === name)) throw new Error('Missing Computer Use tool: ' + name);
  for (const name of ['desktop_click', 'desktop_scroll', 'desktop_type_text', 'desktop_keypress']) if (!tools.tools.some(tool => tool.name === name)) throw new Error('Desktop interaction should be enabled by default: ' + name);
  const inactiveStatus = await client.callTool({ name: 'computer_status', arguments: {} });
  if (inactiveStatus.isError || JSON.parse(inactiveStatus.content[0]?.text || '{}').active !== false) throw new Error('Computer session should start inactive.');
  const blockedShot = await client.callTool({ name: 'computer_screenshot', arguments: {} });
  if (!blockedShot.isError) throw new Error('Computer screenshot should require an active session.');
  const computerStart = await client.callTool({ name: 'computer_start', arguments: {} });
  if (computerStart.isError || JSON.parse(computerStart.content[0]?.text || '{}').active !== true) throw new Error('computer_start failed.');
  let controlStatus;
  for (let attempt = 0; attempt < 20; attempt++) {
    controlStatus = JSON.parse((await client.callTool({ name: 'computer_control_status', arguments: {} })).content[0]?.text || '{}');
    if (controlStatus.guardActive) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!controlStatus?.guardActive || controlStatus.owner !== 'AI') throw new Error('computer_control_status failed: ' + JSON.stringify(controlStatus));
  const takeControl = JSON.parse((await client.callTool({ name: 'computer_take_control', arguments: {} })).content[0]?.text || '{}');
  if (takeControl.owner !== 'USER') throw new Error('computer_take_control failed: ' + JSON.stringify(takeControl));
  const shotWhileUser = await client.callTool({ name: 'computer_screenshot', arguments: {} });
  if (shotWhileUser.isError || !shotWhileUser.content.some(item => item.type === 'image' && item.mimeType === 'image/png')) throw new Error('computer_screenshot must keep working while USER owns control: ' + JSON.stringify(shotWhileUser.content).slice(0, 500));
  const monitorWhileUser = await client.callTool({ name: 'computer_monitor', arguments: { frames: 1 } });
  if (monitorWhileUser.isError) throw new Error('computer_monitor should keep working while USER owns control: ' + JSON.stringify(monitorWhileUser.content).slice(0, 500));
  const observeWhileUser = await client.callTool({ name: 'computer_observe', arguments: {} });
  if (observeWhileUser.isError) throw new Error('computer_observe should keep working while USER owns control: ' + JSON.stringify(observeWhileUser.content).slice(0, 500));
  const streamWhileUser = await client.callTool({ name: 'computer_stream_start', arguments: {} });
  if (streamWhileUser.isError) throw new Error('computer_stream_start should keep working while USER owns control: ' + JSON.stringify(streamWhileUser.content).slice(0, 500));
  const infoWhileUser = await client.callTool({ name: 'computer_screen_info', arguments: {} });
  if (infoWhileUser.isError) throw new Error('computer_screen_info should keep working while USER owns control: ' + JSON.stringify(infoWhileUser.content).slice(0, 500));
  const returned = JSON.parse((await client.callTool({ name: 'computer_return_control', arguments: {} })).content[0]?.text || '{}');
  if (returned.owner !== 'AI') throw new Error('computer_return_control failed: ' + JSON.stringify(returned));
  const afterReturn = await client.callTool({ name: 'computer_screen_info', arguments: {} });
  if (afterReturn.isError) throw new Error('computer_screen_info should work after control returns: ' + JSON.stringify(afterReturn.content));
  const emergencyResult = await client.callTool({ name: 'computer_emergency_stop', arguments: {} });
  const emergency = JSON.parse(emergencyResult.content[0]?.text || '{}');
  if (!emergencyResult.isError || emergency.error !== 'approval_required' || emergency.riskLevel !== 'HIGH') {
    throw new Error('computer_emergency_stop must remain blocked without explicit approval: ' + JSON.stringify(emergency));
  }
  const afterEmergencyStatus = JSON.parse((await client.callTool({ name: 'computer_status', arguments: {} })).content[0]?.text || '{}');
  const afterEmergencyControl = JSON.parse((await client.callTool({ name: 'computer_control_status', arguments: {} })).content[0]?.text || '{}');
  if (!afterEmergencyStatus.active || afterEmergencyControl.owner !== 'AI') {
    throw new Error('Blocked emergency stop changed desktop state: ' + JSON.stringify({ afterEmergencyStatus, afterEmergencyControl }));
  }
  console.log('CONTROL_OWNER', 'PASS');
  console.log('EMERGENCY_STOP_APPROVAL_GATE', 'PASS');
  const computerShot = await client.callTool({ name: 'computer_screenshot', arguments: {} });
  if (computerShot.isError || !computerShot.content.some(item => item.type === 'image' && item.mimeType === 'image/png')) throw new Error('computer_screenshot failed.');
  const computerMonitor = await client.callTool({ name: 'computer_monitor', arguments: { frames: 2, intervalMs: 66 } });
  const monitorInfo = JSON.parse(computerMonitor.content.find(item => item.type === 'text')?.text || '{}');
  if (computerMonitor.isError || computerMonitor.content.filter(item => item.type === 'image' && item.mimeType === 'image/png').length !== 2 || monitorInfo.framesCaptured !== 2 || monitorInfo.capturedAt?.length !== 2) throw new Error('computer_monitor burst capture failed: ' + JSON.stringify(computerMonitor.content).slice(0, 300));
  const screenInfo = await client.callTool({ name: 'computer_screen_info', arguments: {} });
  if (screenInfo.isError || !JSON.stringify(screenInfo.content).includes('monitorCount')) throw new Error('computer_screen_info failed: ' + JSON.stringify(screenInfo.content));
  const accessibility = await client.callTool({ name: 'computer_accessibility_tree', arguments: { maxNodes: 20, maxDepth: 2 } });
  const accessibilityInfo = JSON.parse(accessibility.content[0]?.text || '{}');
  if (accessibility.isError || !Array.isArray(accessibilityInfo.nodes) || accessibilityInfo.count !== accessibilityInfo.nodes.length) throw new Error('computer_accessibility_tree failed: ' + JSON.stringify(accessibility.content).slice(0, 400));
  const windows = await client.callTool({ name: 'computer_get_windows', arguments: {} });
  if (windows.isError) throw new Error('computer_get_windows failed: ' + JSON.stringify(windows.content));
  const windowList = JSON.parse(windows.content[0]?.text || '[]');
  if (!Array.isArray(windowList) || !windowList.some(w => Number.isInteger(w.processId) && typeof w.processName === 'string' && typeof w.title === 'string')) throw new Error('computer_get_windows returned an unexpected shape: ' + JSON.stringify(windows.content).slice(0, 300));
  const observe = await client.callTool({ name: 'computer_observe', arguments: { quality: 50, maxWidth: 640 } });
  const observeInfo = JSON.parse(observe.content[0]?.text || '{}');
  if (observe.isError || observeInfo.status !== 'success' || !observeInfo.hash || observe.content[1]?.mimeType !== 'image/jpeg') throw new Error('computer_observe failed: ' + JSON.stringify(observe.content).slice(0, 300));
  const cursorPos = execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position.X.ToString() + "," + [System.Windows.Forms.Cursor]::Position.Y.ToString()'], { encoding: 'utf8' }).trim().split(',').map(Number);
  const moveFeedback = await client.callTool({ name: 'computer_move', arguments: { x: cursorPos[0], y: cursorPos[1], coordinateSpace: 'physical', feedback: true } });
  const moveInfo = JSON.parse(moveFeedback.content[0]?.text || '{}');
  if (moveFeedback.isError || moveInfo.status !== 'success' || moveInfo.action !== 'computer_move' || typeof moveInfo.changed !== 'boolean' || typeof moveInfo.actionMs !== 'number' || !moveInfo.hash) throw new Error('computer_move feedback failed: ' + JSON.stringify(moveFeedback.content).slice(0, 300));
  const focusFail = await client.callTool({ name: 'computer_focus', arguments: { processId: 2147483000, feedback: true } });
  const focusFailInfo = JSON.parse(focusFail.content[0]?.text || '{}');
  if (!focusFail.isError || focusFailInfo.status !== 'failed' || focusFailInfo.action !== 'computer_focus') throw new Error('computer_focus feedback failed status: ' + JSON.stringify(focusFail.content).slice(0, 300));
  const waitChange = await client.callTool({ name: 'computer_wait_change', arguments: { timeoutMs: 400, quality: 50, maxWidth: 640, includeImage: false } });
  const waitInfo = JSON.parse(waitChange.content[0]?.text || '{}');
  if (waitChange.isError || !['success', 'timeout'].includes(waitInfo.status) || typeof waitInfo.elapsedMs !== 'number' || waitInfo.elapsedMs < 50) throw new Error('computer_wait_change failed: ' + JSON.stringify(waitChange.content).slice(0, 300));
  const feedbackStatus = await client.callTool({ name: 'computer_feedback_status', arguments: {} });
  const feedbackStatusInfo = JSON.parse(feedbackStatus.content[0]?.text || '{}');
  if (feedbackStatus.isError || feedbackStatusInfo.lastAction?.action !== 'computer_focus' || feedbackStatusInfo.lastAction?.status !== 'failed' || !feedbackStatusInfo.observation?.hash) throw new Error('computer_feedback_status failed: ' + JSON.stringify(feedbackStatus.content).slice(0, 300));
  console.log('FEEDBACK_LOOP', 'PASS', 'observe=' + observeInfo.frameBytes + 'B', 'wait=' + waitInfo.status);
  const streamStart = await client.callTool({ name: 'computer_stream_start', arguments: {} });
  const streamInfo = JSON.parse(streamStart.content[0]?.text || '{}');
  if (streamStart.isError || streamInfo.active !== true || !streamInfo.streamUrl || !streamInfo.latestUrl || streamInfo.fps !== 8 || streamInfo.maxWidth !== 1648) throw new Error('computer_stream_start defaults failed: ' + JSON.stringify(streamStart.content));
  const authHeader = { authorization: 'Bearer ' + smokeScreenToken };
  const unauthLatest = await fetch(streamInfo.latestUrl);
  if (unauthLatest.status !== 401) throw new Error('Screen stream must require Bearer authentication, got ' + unauthLatest.status);
  const latest = await fetch(streamInfo.latestUrl, { headers: authHeader });
  const latestBytes = Buffer.from(await latest.arrayBuffer());
  if (latest.status !== 200 || latest.headers.get('content-type') !== 'image/jpeg' || latestBytes[0] !== 0xFF || latestBytes[1] !== 0xD8) throw new Error('Screen latest frame is not a JPEG: status=' + latest.status + ' bytes=' + latestBytes.length);
  const streamAbort = new AbortController();
  const streamResponse = await fetch(streamInfo.streamUrl, { headers: authHeader, signal: streamAbort.signal });
  if (streamResponse.status !== 200 || !String(streamResponse.headers.get('content-type')).startsWith('multipart/x-mixed-replace')) throw new Error('Screen stream did not open: ' + streamResponse.status);
  const reader = streamResponse.body.getReader();
  let streamChunks = 0, streamHeader = '', streamBytes = 0;
  const streamDeadline = Date.now() + 10000;
  while (streamBytes < 2000 && Date.now() < streamDeadline) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!streamHeader) streamHeader = Buffer.from(value).subarray(0, 200).toString('latin1');
    streamBytes += value.length;
    streamChunks++;
  }
  streamAbort.abort();
  if (!streamChunks || !streamHeader.includes('Content-Type: image/jpeg') || streamBytes < 2000) throw new Error('Screen stream sent no JPEG frame.');
  await new Promise(resolve => setTimeout(resolve, 300));
  const streamStatus = await client.callTool({ name: 'computer_stream_status', arguments: {} });
  const streamStatusInfo = JSON.parse(streamStatus.content[0]?.text || '{}');
  if (streamStatus.isError || streamStatusInfo.active !== true || streamStatusInfo.framesCaptured < 1 || streamStatusInfo.subscribers !== 0) throw new Error('computer_stream_status failed: ' + JSON.stringify(streamStatus.content));
  console.log('SCREEN_STREAM', 'PASS', 'latest=' + latestBytes.length + 'B', 'streamChunks=' + streamChunks);
  const computerStop = await client.callTool({ name: 'computer_stop', arguments: {} });
  if (computerStop.isError || JSON.parse(computerStop.content[0]?.text || '{}').active !== false) throw new Error('computer_stop failed.');
  const stoppedStream = await fetch(streamInfo.latestUrl, { headers: authHeader });
  if (stoppedStream.status !== 409) throw new Error('computer_stop should stop the screen stream, got ' + stoppedStream.status);
  const streamStop = await client.callTool({ name: 'computer_stream_stop', arguments: {} });
  if (streamStop.isError || JSON.parse(streamStop.content[0]?.text || '{}').active !== false) throw new Error('computer_stream_stop failed.');
  console.log('SCREEN_STREAM_STOP', 'PASS');
  const stoppedShot = await client.callTool({ name: 'computer_screenshot', arguments: {} });
  if (!stoppedShot.isError) throw new Error('Computer screenshot should be blocked after computer_stop.');
  console.log('COMPUTER_USE_TOOLS_AND_SESSION', 'PASS');
  if (!tools.tools.some(t => t.name === 'work_trace')) throw new Error('work_trace tool is missing');
  const traceStart = await client.callTool({ name: 'work_trace', arguments: { action: 'start', goal: 'Bridge smoke test', summary: 'Checking explicit task trace lifecycle.' } });
  if (traceStart.isError || !JSON.stringify(traceStart.content).includes('traceId')) throw new Error('work_trace start failed');
  const traceUpdate = await client.callTool({ name: 'work_trace', arguments: { action: 'update', summary: 'Trace update passed.', rationale: 'Verifying explicit summary capture.' } });
  if (traceUpdate.isError || !JSON.stringify(traceUpdate.content).includes('traceId')) throw new Error('work_trace update failed');
  const traceEnd = await client.callTool({ name: 'work_trace', arguments: { action: 'end', summary: 'Trace lifecycle passed.' } });
  if (traceEnd.isError || !JSON.stringify(traceEnd.content).includes('traceId')) throw new Error('work_trace end failed');
  console.log('WORK_TRACE', 'PASS');
  const skillsList = await client.callTool({ name: 'skills_list', arguments: {} });
  const listedSkills = JSON.parse(skillsList.content[0]?.text || '{}');
  const firstSkill = listedSkills.skills?.[0];
  if (skillsList.isError || !firstSkill?.name) throw new Error('Skills discovery failed: ' + JSON.stringify(skillsList.content));
  const skillsGet = await client.callTool({ name: 'skills_get', arguments: { name: firstSkill.name } });
  if (skillsGet.isError || !JSON.stringify(skillsGet.content).includes(firstSkill.name)) throw new Error('Skills loading failed: ' + JSON.stringify(skillsGet.content));
  const skillsSearch = await client.callTool({ name: 'skills_search', arguments: { query: firstSkill.name } });
  const searchResult = JSON.parse(skillsSearch.content[0]?.text || '{}');
  if (skillsSearch.isError || !searchResult.matches?.some(skill => skill.name === firstSkill.name)) throw new Error('Skills search failed: ' + JSON.stringify(skillsSearch.content));
  const skillsReload = await client.callTool({ name: 'skills_reload', arguments: {} });
  const reloadResult = JSON.parse(skillsReload.content[0]?.text || '{}');
  if (skillsReload.isError || reloadResult.refreshed !== true) throw new Error('Skills reload failed');
  console.log('SKILLS_ENGINE', 'PASS');
  const requiredTaskTools = ['task_create','task_list','task_get','task_update','task_cancel','request_user_input'];
  for (const name of requiredTaskTools) if (!tools.tools.some(tool => tool.name === name)) throw new Error('Missing task/elicitation tool: ' + name);
  const createdTaskResult = await client.callTool({ name: 'task_create', arguments: { title: 'Bridge task smoke test', description: 'Verify durable task lifecycle.' } });
  const createdTask = JSON.parse(createdTaskResult.content[0]?.text || '{}').task;
  if (createdTaskResult.isError || !createdTask?.id || createdTask.status !== 'queued') throw new Error('task_create failed');
  const runningTaskResult = await client.callTool({ name: 'task_update', arguments: { taskId: createdTask.id, status: 'running', summary: 'Smoke test running.' } });
  if (runningTaskResult.isError || !JSON.stringify(runningTaskResult.content).includes('running')) throw new Error('task_update running failed');
  const completedTaskResult = await client.callTool({ name: 'task_update', arguments: { taskId: createdTask.id, status: 'completed', summary: 'Smoke test completed.' } });
  if (completedTaskResult.isError || !JSON.stringify(completedTaskResult.content).includes('completed')) throw new Error('task_update completed failed');
  const fetchedTaskResult = await client.callTool({ name: 'task_get', arguments: { taskId: createdTask.id } });
  if (fetchedTaskResult.isError || !JSON.stringify(fetchedTaskResult.content).includes(createdTask.id)) throw new Error('task_get failed');
  const listedTasksResult = await client.callTool({ name: 'task_list', arguments: { status: 'completed', limit: 10 } });
  if (listedTasksResult.isError || !JSON.stringify(listedTasksResult.content).includes(createdTask.id)) throw new Error('task_list failed');
  const cancelledTaskResult = await client.callTool({ name: 'task_create', arguments: { title: 'Bridge cancellation smoke test' } });
  const cancellableTask = JSON.parse(cancelledTaskResult.content[0]?.text || '{}').task;
  const cancelResult = await client.callTool({ name: 'task_cancel', arguments: { taskId: cancellableTask.id } });
  if (cancelResult.isError || !JSON.stringify(cancelResult.content).includes('cancelled')) throw new Error('task_cancel failed');
  console.log('TASK_RUNTIME', 'PASS');
  console.log('ELICITATION_TOOL', 'REGISTERED');
  const info = await client.callTool({ name: 'system_info', arguments: {} });
  if (info.isError) throw new Error('system_info failed');
  console.log('SYSTEM_INFO', 'PASS');
  const createExternal = await client.callTool({ name: 'create_directory', arguments: { path: externalWorkspace } });
  if (createExternal.isError) throw new Error('create_directory outside approved roots failed: ' + JSON.stringify(createExternal.content));
  const downgradedApproval = await client.callTool({ name: 'safety_request_approval', arguments: { action: 'run_powershell', params: { command: 'Remove-Item -LiteralPath C:\\\\Temp\\\\td-test' }, riskLevel: 'HIGH' } });
  if (!downgradedApproval.isError) throw new Error('safety gate accepted a downgraded approval level for a CRITICAL command');
  const writeApproval = await client.callTool({ name: 'safety_request_approval', arguments: { action: 'write_file', params: { path: sample, content: 'REMOTE_BRIDGE_FILE_OK', overwrite: true }, target: sample, context: 'Bridge smoke test temporary file', riskLevel: 'HIGH', impact: 'Create or overwrite the temporary smoke-test file.' } });
  if (writeApproval.isError) throw new Error('write_file approval request failed: ' + JSON.stringify(writeApproval.content));
  const approvalToken = JSON.parse(writeApproval.content[0]?.text || '{}').tokenId;
  if (!approvalToken) throw new Error('write_file approval token missing');
  const writeBlockedPending = await client.callTool({ name: 'write_file', arguments: { path: sample, content: 'REMOTE_BRIDGE_FILE_OK', overwrite: true, __approvalToken: approvalToken, __approvalTarget: sample, __approvalContext: 'Bridge smoke test temporary file' } });
  if (!writeBlockedPending.isError) throw new Error('write_file accepted an unapproved pending token');
  const writeConfirmed = await client.callTool({ name: 'safety_consume_approval', arguments: { tokenId: approvalToken, action: 'write_file', params: { path: sample, content: 'REMOTE_BRIDGE_FILE_OK', overwrite: true }, target: sample, context: 'Bridge smoke test temporary file' } });
  if (writeConfirmed.isError) throw new Error('write_file approval confirmation failed: ' + JSON.stringify(writeConfirmed.content));
  const write = await client.callTool({ name: 'write_file', arguments: { path: sample, content: 'REMOTE_BRIDGE_FILE_OK', overwrite: true, __approvalToken: approvalToken, __approvalTarget: sample, __approvalContext: 'Bridge smoke test temporary file' } });
  if (write.isError) throw new Error('write_file failed: ' + JSON.stringify(write.content));
  const writeReplay = await client.callTool({ name: 'write_file', arguments: { path: sample, content: 'REMOTE_BRIDGE_FILE_OK', overwrite: true, __approvalToken: approvalToken, __approvalTarget: sample, __approvalContext: 'Bridge smoke test temporary file' } });
  if (!writeReplay.isError) throw new Error('write_file accepted a reused approval token');
  console.log('FILE_WRITE', 'PASS');
  const read = await client.callTool({ name: 'read_file', arguments: { path: sample } });
  if (read.isError || !JSON.stringify(read.content).includes('REMOTE_BRIDGE_FILE_OK')) throw new Error('read_file failed: ' + JSON.stringify(read.content));
  console.log('FILE_READ', 'PASS');
  const externalList = await client.callTool({ name: 'list_directory', arguments: { path: externalWorkspace } });
  if (externalList.isError || !JSON.stringify(externalList.content).includes('mcp-smoke-test.txt')) throw new Error('External directory access failed: ' + JSON.stringify(externalList.content));
  console.log('UNRESTRICTED_FILESYSTEM_ACCESS', 'PASS');
  const ps = await client.callTool({ name: 'run_powershell', arguments: { command: "'REMOTE_BRIDGE_POWERSHELL_OK'", cwd: path.join(root, 'workspace') } });
  if (ps.isError || !JSON.stringify(ps.content).includes('REMOTE_BRIDGE_POWERSHELL_OK')) throw new Error('run_powershell failed: ' + JSON.stringify(ps.content));
  console.log('POWERSHELL', 'PASS');
  const shot = await client.callTool({ name: 'desktop_screenshot', arguments: {} });
  console.log('SCREENSHOT', shot.isError ? JSON.stringify(shot.content) : `${shot.content[0]?.mimeType} ${shot.content[0]?.data?.length || 0} base64 chars`);
} finally {
  await client.close().catch(() => {});
  await fs.rm(externalWorkspace, { recursive: true, force: true }).catch(() => {});
}
