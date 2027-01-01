import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
const ui = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const upstreams = await readFile(new URL('../remote-mcp-bridge/upstreams.mjs', import.meta.url), 'utf8');
const bridge = await readFile(new URL('../remote-mcp-bridge/index.mjs', import.meta.url), 'utf8');
const desktop = await readFile(new URL('../apps/desktop/src-tauri/src/main.rs', import.meta.url), 'utf8');
const desktopShell = await readFile(new URL('../apps/desktop/src/main.ts', import.meta.url), 'utf8');
const launcher = await readFile(new URL('../scripts/Start-Dashboard.ps1', import.meta.url), 'utf8');

test('AI Reasoning coalesces queued MCP events and deduplicates repeated events', () => {
  const start=server.indexOf('async function enqueueAIActivity(');
  const end=server.indexOf('async function generateAIActivity(',start);
  const enqueue=server.slice(start,end);
  assert.ok(start>=0&&end>start);
  assert.match(enqueue, /event\.category!=='mcp'/);
  assert.match(enqueue, /!\['done','error'\]\.includes\(status\)/);
  assert.match(enqueue, /aiActivityJobs\.find\(job=>job\.key===key/);
  assert.match(enqueue, /aiActivityJobs\.find\(item=>item\.aiStatus==='queued'\)/);
  assert.match(enqueue, /job\.items\.push\(event\)/);
  assert.match(enqueue, /aiActivityJobs=aiActivityJobs\.slice\(0,100\)/);
});

test('AI Reasoning receives the current MCP event batch, latest Tool result, and previous reasoning', () => {
  const start=server.indexOf('async function generateAIActivity(event,context={})');
  const generator=server.slice(start,start+7000);
  assert.ok(start>=0);
  assert.match(generator, /context\.events/);
  assert.match(generator, /context\.latestToolResult\|\|null/);
  assert.match(generator, /context\.previousReasoning/);
  assert.match(generator, /clean\(JSON\.stringify\(reasoningInput\)\)/);
  assert.match(generator, /maxOutputTokens:500/);
  assert.match(generator, /max_tokens:500/);
});

test('Live Reasoning syncs queued jobs without replacing the terminal log view', () => {
  assert.match(ui,/async function queueAIActivityBatch\(\)/);
  assert.match(ui,/await syncAIActivityJobs\(\)/);
  assert.match(ui,/function applyAIActivityJobs\(jobs\)/);
  assert.match(ui,/aiActivityHistory=next/);
  assert.match(ui,/function renderLogs\(\)\{renderLiveActivity\(\);\}/);
});

test('Add Tunnel clears the real Tunnel ID field and has no stale id reference', () => {
  assert.match(ui, /id="tunnelId"/);
  assert.doesNotMatch(ui, /newTunnelId/);
});

test('AI and Tunnel keys use separate inputs with their own save actions', () => {
  assert.match(ui, /id="aiActivityApiKey"/);
  assert.match(ui, /id="newTunnelKey"/);
  assert.match(ui, /id="defaultTunnelKey"/);
  assert.match(ui, /\$\('#addTunnel'\)\.onclick[\s\S]{0,400}#newTunnelKey/);
  assert.match(ui, /\$\('#saveKey'\)\.onclick[\s\S]{0,200}#defaultTunnelKey/);
  assert.doesNotMatch(ui, /\$\('#saveKey'\)\.onclick[\s\S]{0,200}#aiActivityApiKey/);
});

test('Theme tokens define every variable the UI consumes', () => {
  const block = ui.match(/<style id="td-theme-tokens">([\s\S]*?)<\/style>/);
  assert.ok(block, 'theme token block must exist');
  for (const name of ['--text', '--muted', '--card', '--surface', '--border', '--line', '--accent']) {
    assert.match(block[1], new RegExp(name + ':var\\(--td-'));
  }
  assert.match(block[1], /--td-accent-soft:#15352d/);
  assert.match(block[1], /--td-muted:#5f6975!important/);
});

test('Frosted Slate Glass defines one authoritative palette per theme', () => {
  const palettes = { light: [], dark: [] };
  for (const match of ui.matchAll(/body\[data-theme="(light|dark)"\]\s*\{([^{}]*)\}/g)) {
    const [, theme, declarations] = match;
    if (/--td-bg\s*:/.test(declarations) && /!important/.test(declarations)) {
      palettes[theme].push(declarations);
    }
  }
  assert.equal(palettes.light.length, 1, 'Light Mode must have one authoritative token palette');
  assert.equal(palettes.dark.length, 1, 'Dark Mode must have one authoritative token palette');
  assert.match(palettes.light[0], /--td-bg:\s*#F3F3F3/i);
  assert.match(palettes.dark[0], /--td-bg:\s*#0D1316/i);
  assert.match(palettes.light[0], /--td-accent:\s*#527FA8/i);
  assert.match(palettes.dark[0], /--td-accent:\s*#78AFA2/i);
});
test('Light theme keeps a single card surface per page', () => {
  const block = ui.match(/<style id="td-theme-tokens">([\s\S]*?)<\/style>/)[1];
  assert.match(block, /\.page-panel\{background:transparent!important;border:0!important;box-shadow:none!important/);
  assert.match(block, /#page-overview #tunnelInstances>article\{background:var\(--td-soft\)!important;border:0!important/);
  assert.match(block, /#aiCollaborationPanel\.td-collab-app\{background:var\(--td-panel\)!important;border:0!important/);
});

test('Serena and uv install buttons resolve their accent colour in both themes', () => {
  assert.doesNotMatch(ui, /var\(--td-anthro-accent\)/);
  assert.match(ui, /#installSerena,#installUv\{[^}]*var\(--td-anthro-accent,#1e4d86\)/);
});

test('Live Log collapses repeated events and the empty chat card stays compact', () => {
  assert.match(ui, /id="logCollapse"/);
  assert.match(ui, /repeatCount/);
  assert.match(ui, /const visibleRows=collapsed\.slice\(0,200\)/);
  assert.match(ui, /for\(const item of visibleRows\)/);
  assert.match(ui, /:not\(:has\(\.td-chat-transcript > \*\)\)/);
});

test('Tool Center renders the live Bridge catalog from /api/tools instead of a hard-coded list', () => {
  assert.match(ui, /api\('\/api\/tools'/);
  assert.match(ui, /name\.startsWith\('serena__'\)/);
  assert.doesNotMatch(ui, /browser_pairing_info','browser_status'/);
});

test('Live Activity merges every Tunnel log source and labels the owning instance', () => {
  const live=server.slice(server.indexOf('async function liveLogs()'),server.indexOf('async function usageSummary()'));
  assert.match(live, /readJsonlRecords\(ACTIVITY_FILE,2\*1024\*1024,1200\)/);
  assert.match(live, /readJsonlRecords\(source\.activityFile,2\*1024\*1024,1200\),apiActivityByAt,source\.name\)/);
  assert.match(live, /readJsonlRecords\(source\.logFile,160\*1024,20\),source\.name\)/);
  assert.match(server, /async function multiTunnelLogSources\(\)/);
  assert.match(server, /multiTunnel\.logSources\(\)\)\.filter\(source=>!source\.legacy\)/);
  assert.match(server, /async function watchTunnelLogFiles\(\)/);
  assert.match(server, /void watchTunnelLogFiles\(\);void multiTunnel\.monitor\(\)/);
  assert.match(ui, /item\.instanceName\|\|''/);
  assert.match(ui, /' · '\+instanceLabel/);
});

test('Live Activity exposes category and status filters with the Terminal layout', () => {
  assert.match(ui, /id="logCategory"/);
  assert.match(ui, /id="logStatus"/);
  assert.match(ui, /Terminal \/ PowerShell/);
  assert.match(ui, /LIVE ACTIVITY · COMMAND TRACE/);
  assert.match(ui, /function renderLiveActivity\(\)/);
});
test('live reasoning uses the model selected and saved by the user', () => {
  assert.match(server, /const config=await readAIConfig\(\),liveModel=config\.model/);
  assert.match(server, /No AI model selected/);
});

test('AI Reasoning pipeline stays active while the visible Live Log remains Terminal output', () => {
  const render=ui.slice(ui.indexOf('function renderLogs(){'),ui.indexOf('const liveIndicator=',ui.indexOf('function renderLogs(){')));
  assert.equal(render.trim(),'function renderLogs(){renderLiveActivity();}');
  assert.match(ui,/aiActivityHistory=next/);
  assert.match(ui,/function applyAIActivityJobs\(jobs\)/);
  assert.match(ui,/renderLiveActivity\(\);/);
});

test('AI Reasoning does not re-enqueue historical MCP logs after syncing jobs', () => {
  const apply = ui.slice(ui.indexOf('function applyAIActivityJobs'), ui.indexOf('async function syncAIActivityJobs'));
  assert.match(apply, /aiActivitySeenKeys\.add\(aiActivityItemKey\(item\)\)/);
  assert.doesNotMatch(apply, /aiActivitySeenKeys=new Set/);
  assert.match(ui, /function aiActivityItemKey\(item\)\{const command=String\(item\?\.details\?\.command/);
  assert.match(ui, /if\(!logsLoaded\)return;/);
  assert.match(ui, /cachedLogs=data\.items\|\|\[\];logsLoaded=true/);
  assert.match(ui, /const unique=new Map\(\),priority=/);
  assert.match(server, /traceLine=command\.split\(String\.fromCharCode\(10\)\)/);
  assert.match(server, /job\.items\.some\(item=>aiActivityEventKey\(item\)===key\)/);
});
test('AI activity enqueue does not trigger a redundant Live Log scan and batches log updates', () => {
  assert.ok(server.includes("if(req.method!=='GET'&&endpoint!=='/api/ai/activity')scheduleLogUpdate();"));
  assert.ok(server.includes(`let logUpdateTimer=null;function scheduleLogUpdate(){if(!sseClients.size||logUpdateTimer)return;logUpdateTimer=setTimeout(()=>{logUpdateTimer=null;if(sseClients.size)pushUpdate('logs');},800);logUpdateTimer.unref?.();}`));
});
test('Live Log caps visible rows and the live indicator does not animate continuously', () => {
  assert.ok(ui.includes('const visibleRows=collapsed.slice(0,200)'));
  assert.doesNotMatch(ui, /animation:livePulse/);
  assert.doesNotMatch(ui, /@keyframes livePulse/);
});

test('Live Activity prepends only new rows, skips unchanged renders, and caps the DOM', () => {
  assert.match(ui, /function createLiveActivityRow\(item\)/);
  assert.match(ui, /box\.insertBefore\(fragment,box\.firstChild\)/);
  assert.match(ui, /while\(box\.children\.length>visibleRows\.length\)/);
  assert.match(ui, /nextKeys\.every\(\(key,index\)=>key===liveRenderedKeys\[index\]\)\)return/);
});

test('Live Log incrementally reads JSONL and parses only appended records after initialization', () => {
  assert.match(server, /const jsonlRecordReader=createJsonlRecordReader\(\)/);
  assert.match(server, /async function readJsonlRecords\(file,maxBytes,maxRecords\)/);
  const live=server.slice(server.indexOf('async function liveLogs()'),server.indexOf('async function usageSummary()'));
  assert.match(live, /readJsonlRecords\(ACTIVITY_FILE,2\*1024\*1024,1200\)/);
  assert.doesNotMatch(live, /readTailText\(/);
});

test('Health checks slow down without viewers and return to 15 seconds with an SSE viewer', () => {
  assert.match(server, /setTimeout\(runHealthCheck,sseClients\.size\?15000:30000\)/);
  assert.match(server, /sseClients\.add\(res\);scheduleHealthCheck\(\)/);
  assert.match(server, /sseClients\.delete\(res\);scheduleHealthCheck\(\)/);
});

test('Serena is optional without changing the default enabled behavior', () => {
  assert.match(server, /serenaEnabled:saved\.serenaEnabled!==false/);
  assert.match(server, /TUNNEL_DASHBOARD_SERENA_ENABLED/);
  assert.match(upstreams, /if \(process\.env\.TUNNEL_DASHBOARD_SERENA_ENABLED !== '0'\)/);
  assert.match(bridge, /: toolDefinitions\.length/);
  assert.match(server, /async function bridgeStatusReady\(v\)/);
});

test('Archived logs require explicit preview and confirmation before deletion', () => {
  assert.match(server, /async function previewLogArchives\(retentionDays=30\)/);
  assert.match(server, /body\.confirm!==true/);
  assert.match(server, /name\.startsWith\('activity\.'\)/);
  assert.match(ui, /id="logRetentionDays"/);
  assert.match(ui, /id="previewArchives"/);
  assert.match(ui, /id="cleanArchives"/);
  assert.match(ui, /confirm\('ยืนยันลบ/);
});

test('System Tray is opt-in and closing without it exits the desktop shell safely', () => {
  assert.match(desktop, /fn tray_enabled\(\) -> bool/);
  assert.match(desktop, /if tray_active \{/);
  assert.match(desktop, /shutdown_backend\(&app\)/);
  assert.match(server, /await multiTunnel\.shutdown\(\)/);
  assert.match(server, /await stopTunnel\(\)/);
  assert.match(server, /stopAllProjectProcesses\(\)/);
  assert.match(ui, /id="trayEnabled"/);
  assert.match(launcher, /\$TrayEnabled = \$false/);
  assert.match(launcher, /if \(\$TrayEnabled -and/);
  assert.match(server, /function stopTrayController\(\)/);
  assert.match(server, /Get-CimInstance Win32_Process/);
  assert.match(ui, /id="trayRestartPrompt"/);
  assert.match(ui, /id="restartAppNow"/);
  assert.match(ui, /id="restartAppLater"/);
  assert.match(ui, /type:'td:restart-app'/);
  assert.match(desktop, /fn restart_app\(app: AppHandle\)/);
  assert.match(desktop, /app\.restart\(\)/);
  assert.match(desktop, /restart_app\]\)/);
  assert.match(desktopShell, /event\.source !== frame\.contentWindow/);
  assert.match(desktopShell, /event\.origin !== "http:\/\/127\.0\.0\.1:3211"/);
  assert.match(desktopShell, /invoke\("restart_app"\)/);
});

test('AI Reasoning skips unchanged DOM renders and duplicate queue renders', () => {
  const start=ui.indexOf('function applyAIActivityJobs(jobs)');
  const end=ui.indexOf('async function syncAIActivityJobs()',start);
  const apply=ui.slice(start,end);
  assert.match(apply,/signature!==aiActivityRenderSignature/);
  assert.match(apply,/aiActivityRenderSignature=signature;renderLogs\(\)/);
  const queue=ui.slice(ui.indexOf('async function queueAIActivityBatch()'),ui.indexOf('async function loadLogs()'));
  const logs=ui.slice(ui.indexOf('async function loadLogs()'),ui.indexOf('function renderLogs()'));
  assert.doesNotMatch(queue,/cachedLogs=data\.items\|\|\[\];renderLogs\(\)/);
  assert.doesNotMatch(logs,/cachedLogs=data\.items\|\|\[\];renderLogs\(\)/);
});


test('Live Log displays raw events regardless of AI provider connection state', () => {
  assert.match(ui,/async function syncAIReasoningAvailability\(\)/);
  assert.match(ui,/function renderRawMCPLogs\(box\)/);
  assert.match(ui,/function renderLogs\(\)\{renderLiveActivity\(\);\}/);
  assert.match(ui,/function renderLiveActivity\(\)/);
});


test('Terminal Live Log uses the supplied log-command-entry layout and newest-first ordering', () => {
  const start=ui.indexOf('function createLiveActivityRow(item){');
  const end=ui.indexOf("$('#logCategory')?.addEventListener",start);
  const render=ui.slice(start,end);
  assert.ok(start>=0&&end>start);
  assert.match(render,/Date\.parse\(b\.at\|\|''\)\|\|0\).*Date\.parse\(a\.at\|\|''\)\|\|0\)/);
  assert.match(render,/log-command-entry/);
  assert.match(render,/log-detail-meta/);
  assert.match(render,/log-detail-value/);
  assert.match(render,/log-detail-location/);
  assert.match(ui,/\.primary-live-log \.log-command-entry/);
  assert.doesNotMatch(ui,/terminal-log-row/);
  assert.doesNotMatch(ui,/log-reasoning-label">AI Reasoning/);
});

test('Raw Live Log sorts all entries newest first instead of reversing the API result', () => {
  const start=ui.indexOf('function renderRawMCPLogs(box)');
  const end=ui.indexOf('function aiActivitySentence',start);
  const render=ui.slice(start,end);
  assert.ok(start>=0&&end>start);
  assert.ok(render.includes('cachedLogs.slice().sort((a,b)=>'));
  assert.ok(render.includes('return atB-atA'));
  assert.ok(!render.includes('cachedLogs.slice().reverse()'));
});

const dashboardBaseUrl = process.env.TD_TEST_BASE_URL || 'http://127.0.0.1:3211';
let dashboardHttpAvailable = false;
try {
  const response = await fetch(`${dashboardBaseUrl}/api/settings`, { signal: AbortSignal.timeout(1500) });
  dashboardHttpAvailable = response.ok;
} catch {}

test('HTTP /api/settings accepts ordinary settings updates without a destructive-action confirmation', { skip: !dashboardHttpAvailable }, async () => {
  const currentResponse = await fetch(`${dashboardBaseUrl}/api/settings`);
  assert.equal(currentResponse.status, 200);
  const current = await currentResponse.json();
  assert.ok(current.settings);
  assert.ok([7, 30].includes(current.settings.retentionDays));

  const response = await fetch(`${dashboardBaseUrl}/api/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(current.settings),
  });
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.settings, current.settings);
});

test('HTTP /api/logs/archives/clean rejects requests unless confirm is exactly true', { skip: !dashboardHttpAvailable }, async () => {
  for (const body of [{}, { confirm: false }, { confirm: 'true' }, { confirm: 1 }]) {
    const response = await fetch(`${dashboardBaseUrl}/api/logs/archives/clean`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 500);
    const result = await response.json();
    assert.match(result.error, /Explicit confirmation is required/);
  }
});

test('TD keeps functional motion for controls and progress while suppressing decorative motion', () => {
  assert.match(ui, /TD FUNCTIONAL MOTION: restore state and progress feedback only/);
  assert.match(ui, /\.td-chat-drawer\s*\{\s*transition:\s*transform \.22s ease !important/);
  assert.match(ui, /\.process-switch::after[\s\S]*?transition:\s*transform \.15s ease !important/);
  assert.match(ui, /\.ctx-progress > span[\s\S]*?transition:\s*width \.25s ease !important/);
  assert.match(ui, /\.progress-track span\s*\{\s*animation:\s*installPulse 1\.2s ease-in-out infinite alternate !important/);
  assert.match(ui, /\.ai-activity-indicator\[data-state="thinking"\][\s\S]*?animation:\s*aiActivityIndicatorPulse 1\.2s ease-in-out infinite !important/);
  assert.match(ui, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(ui, /scroll-behavior\s*:\s*smooth/i);
  assert.match(ui, /\.td-chat-drawer\.open\s*\{\s*transform:\s*translateX\(0\)/);
  assert.match(ui, /process-switch\[aria-checked=/);
});
test('TD navigation toolbar CSS block closes before following selectors', () => {
  assert.equal((ui.match(/body\[data-theme\] \.nav-toolbar>\.nav-chips\{display:grid;grid-template-columns:repeat\(4,minmax\(0,1fr\)\);width:100%;max-width:100%;\}/g) || []).length, 2);
});