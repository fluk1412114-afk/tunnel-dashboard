import test from 'node:test';
import assert from 'node:assert/strict';
import * as z from 'zod/v4';
import { registerCodeTools } from './code-tools.mjs';
import { registerLspTools } from './lsp-tools.mjs';

function collect(register) {
  const names = [];
  register({ server: { registerTool: name => names.push(name) }, z, safePath: async value => value, textResult: v => v, errorResult: e => e });
  return names;
}

test('code and LSP tools register the full 13-tool set', () => {
  const code = collect(registerCodeTools);
  const lsp = collect(registerLspTools);
  assert.deepEqual(code, ['edit_block', 'replace_content', 'replace_in_files', 'search_for_pattern', 'find_file']);
  assert.equal(lsp.length, 8);
  assert.equal(code.length + lsp.length, 13);
});
