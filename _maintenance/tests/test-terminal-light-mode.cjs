const fs = require('fs');
const s = fs.readFileSync('index.html', 'utf8');
const start = s.indexOf('<style id="td-terminal-light-mode-fix">');
const end = s.indexOf('</style>', start);
if (start < 0 || end < 0) throw new Error('Terminal light-mode style block missing');
const css = s.slice(start, end);
const opens = (css.match(/\{/g) || []).length;
const closes = (css.match(/\}/g) || []).length;
if (opens !== closes) throw new Error(`CSS braces mismatch: ${opens}/${closes}`);
for (const selector of ['.live-log-panel.primary-live-log', '.ctx-meter', '.log-filters select', '.log-window', '.log-detail-value', '.log-status.streaming']) {
  if (!css.includes(selector)) throw new Error(`Missing selector ${selector}`);
}
const styles = [...s.matchAll(/<style\b/g)].length;
const closesStyles = [...s.matchAll(/<\/style>/g)].length;
if (styles !== closesStyles) throw new Error(`Style tags mismatch: ${styles}/${closesStyles}`);
console.log(JSON.stringify({styleBlocks: styles, cssRules: (css.match(/\{/g)||[]).length, selectorsChecked: 6, backup: '_maintenance/terminal-light-mode-20261121-201053'}, null, 2));
