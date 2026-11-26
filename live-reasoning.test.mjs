import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const server = await readFile(new URL('./server.mjs', import.meta.url), 'utf8');
const ui = await readFile(new URL('./index.html', import.meta.url), 'utf8');

test('AI Reasoning coalesces queued MCP events and deduplicates repeated events', () => {
  const start=server.indexOf('async function enqueueAIActivity(event)');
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
  assert.match(ui, /for\(const item of collapsed\)/);
  assert.match(ui, /:not\(:has\(\.td-chat-transcript > \*\)\)/);
});

test('Tool Center renders the live Bridge catalog from /api/tools instead of a hard-coded list', () => {
  assert.match(ui, /api\('\/api\/tools'/);
  assert.match(ui, /name\.startsWith\('serena__'\)/);
  assert.doesNotMatch(ui, /browser_pairing_info','browser_status'/);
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
  assert.ok(server.includes(`let logUpdateTimer=null;function scheduleLogUpdate(){if(logUpdateTimer)return;logUpdateTimer=setTimeout(()=>{logUpdateTimer=null;pushUpdate('logs');},250);logUpdateTimer.unref?.();}`));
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
  const start=ui.indexOf('function renderLiveActivity(){');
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
