import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const ui = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('AI activity indicator maps only real job statuses', () => {
  const start = ui.indexOf('function renderAIActivityIndicator()');
  const end = ui.indexOf('el.dataset.state=state;', start);
  assert.ok(start >= 0 && end > start);
  const fn = ui.slice(start, end + 'el.dataset.state=state;'.length);
  // only real statuses from /api/ai/activity
  assert.match(fn, /aiBridgeOffline/);
  assert.match(fn, /recent\.length/);
  assert.match(fn, /'queued','thinking'/);
  assert.match(fn, /'error'/);
  assert.match(fn, /'answered'/);
  assert.match(fn, /'interrupted'/);
  // interrupted must not fall through to Completed
  assert.match(fn, /state='interrupted';label='Interrupted'/);
  // unknown/stale falls back to Idle
  assert.match(fn, /state='idle';label='Idle'/);
});

test('AI activity indicator keeps state styling and active-state feedback', () => {
  assert.match(ui, /\.ai-activity-indicator\[data-state="thinking"\]/);
  assert.match(ui, /@keyframes aiActivityIndicatorPulse/);
  assert.match(ui, /aiActivityIndicatorPulse 1\.2s ease-in-out infinite !important/);
  assert.match(ui, /\.ai-activity-indicator\[data-state="interrupted"\]/);
});
