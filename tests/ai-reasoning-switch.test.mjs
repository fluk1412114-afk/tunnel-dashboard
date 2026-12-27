import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
const ui = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('AI Reasoning switch backend state and queue guards are present', () => {
  assert.match(server, /AI_REASONING_STATE_FILE=path\.join\(LOCAL_STORE,'ai-reasoning-state\.json'\)/);
  assert.match(server, /async function isAIReasoningEnabled\(\)/);
  assert.match(server, /async function writeAIReasoningState\(enabled\)/);
  assert.match(server, /enqueueAIActivity\(event,\{manual=false\}=\{\}\)/);
  assert.match(server, /if\(!manual&&!\(await isAIReasoningEnabled\(\)\)\)return null/);
  assert.match(server, /aiReasoningAbortController/);
  assert.match(server, /signal:controller\.signal/);
  assert.match(server, /signal\?AbortSignal\.any\(\[signal,AbortSignal\.timeout\(180000\)\]\):AbortSignal\.timeout\(180000\)/);

  const disableStart = server.indexOf('async function disableAIReasoning()');
  const disableEnd = server.indexOf('async function generateAIActivity(', disableStart);
  assert.ok(disableStart >= 0 && disableEnd > disableStart, 'disableAIReasoning slice must exist');
  const disable = server.slice(disableStart, disableEnd);
  assert.match(disable, /\.abort\(\)/);
  assert.match(disable, /aiActivityQueue=\[\]/);
  assert.match(disable, /superseded/);
  assert.match(disable, /interrupted/);
  assert.doesNotMatch(disable, /activeKeyId|writeAIKeyEntries|aiCollaboration/);

  const restoreStart = server.indexOf('async function restoreAIActivityJobs()');
  const restoreEnd = server.indexOf('async function pumpAIActivityQueue()', restoreStart);
  assert.ok(restoreStart >= 0 && restoreEnd > restoreStart, 'restoreAIActivityJobs slice must exist');
  assert.match(server.slice(restoreStart, restoreEnd), /isAIReasoningEnabled\(\)/);

  assert.match(server, /reasoningEnabled:await isAIReasoningEnabled\(\)/);
  assert.match(server, /req\.url==='\/api\/ai\/reasoning'/);
  assert.match(server, /manual:b\.manual===true/);
});

test('AI Reasoning switch UI and manual analysis controls are present', () => {
  assert.ok(ui.includes('id="aiReasoningToggle"'));
  assert.ok(ui.includes('id="aiReasoningState"'));
  assert.match(ui, /aiReasoningEnabled/);
  assert.match(ui, /aiReasoningRebaseline/);
  assert.match(ui, /aiReasoningConnected=!!\(nextEnabled&&status\.configured/);
  assert.match(ui, /วิเคราะห์ด้วย AI/);
  assert.match(ui, /manual:true/);
  assert.ok(ui.includes('function createLiveActivityRow(item){'), 'createLiveActivityRow signature must remain exact');
});
