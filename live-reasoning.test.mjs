import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const server = await readFile(new URL('./server.mjs', import.meta.url), 'utf8');
const ui = await readFile(new URL('./index.html', import.meta.url), 'utf8');

test('AI Reasoning accepts only bounded MCP batches', () => {
  assert.match(server, /b\.items\.length>10/);
  assert.match(server, /filter\(item=>item\?\.category==='mcp'\)\.slice\(-10\)/);
});

test('LLM evidence is limited to recent logs, previous sentence, and latest Tool result', () => {
  assert.match(server, /const evidence=\{recentLogs,previousReasoning:clean\(batch\.previousReasoning\)\.slice\(0,240\),latestToolResult:/);
  assert.match(server, /const recentLogs=items\.map/);
  assert.match(server, /output=.*slice\(-1200\)/);
});

test('Live Reasoning shows an immediate placeholder and batches for 300ms', () => {
  assert.match(ui, /if\(entry\.loading\)return 'กำลังคิด\.\.\.'/);
  assert.match(ui, /aiActivityDebounce=setTimeout\(async\(\)=>[\s\S]*?\},300\)/);
  assert.match(ui, /filter\(item=>item\.category==='mcp'\)\.slice\(0,8\)\.reverse\(\)/);
  assert.match(ui, /aiActivityLastKey/);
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

test('AI Reasoning does not render a fake zero-line pending entry while waiting for logs', () => {
  const render=ui.slice(ui.indexOf('function renderLogs(){'),ui.indexOf('const liveIndicator=',ui.indexOf('function renderLogs(){')));
  assert.doesNotMatch(render, /aiActivityPending\)entries\.unshift/);
  assert.match(ui, /aiActivityDebounce=setTimeout\(async\(\)=>/);
});
