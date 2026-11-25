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

test('Live Reasoning syncs queued jobs and shows a clear thinking placeholder', () => {
  assert.match(ui, /async function queueAIActivityBatch\(\)/);
  assert.match(ui, /await syncAIActivityJobs\(\)/);
  assert.match(ui, /if\(isThinking\)\{const pending=document\.createElement\('div'\)/);
  assert.match(ui, /pending\.textContent='[^']*';/);
  assert.ok(ui.includes('กำลังคิด'));
  assert.match(ui, /completedHistory=aiActivityHistory\.filter/);
});

test('Live Log exposes AI Reasoning only, not the old category selector', () => {
  assert.match(ui, /class="log-reasoning-label">AI Reasoning</);
  assert.doesNotMatch(ui, /id="logCategory"/);
  assert.doesNotMatch(ui, /id="logStatus"/);
});

test('live reasoning uses the model selected and saved by the user', () => {
  assert.match(server, /const config=await readAIConfig\(\),liveModel=config\.model/);
  assert.match(server, /No AI model selected/);
});

test('AI Reasoning renders a pending row only while a queued job is thinking', () => {
  const render=ui.slice(ui.indexOf('function renderLogs(){'),ui.indexOf('const liveIndicator=',ui.indexOf('function renderLogs(){')));
  assert.match(render, /const isThinking=aiActivityHistory\.some/);
  assert.match(render, /if\(isThinking\)\{const pending=/);
  assert.match(render, /if\(!entries\.length\)\{if\(!isThinking\)/);
  assert.doesNotMatch(render, /aiActivityPending/);
});

test('AI Reasoning does not re-enqueue historical MCP logs after syncing jobs', () => {
  const apply = ui.slice(ui.indexOf('function applyAIActivityJobs'), ui.indexOf('async function syncAIActivityJobs'));
  assert.match(apply, /aiActivitySeenKeys\.add\(aiActivityItemKey\(item\)\)/);
  assert.doesNotMatch(apply, /aiActivitySeenKeys=new Set/);
  assert.match(ui, /function aiActivityItemKey\(item\)\{return JSON\.stringify\(\[item\.at,item\.message,item\.status,item\.details\?\.command\|\|'',item\.details\?\.path\|\|''\]\);\}/);
});