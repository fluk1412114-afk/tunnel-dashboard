/**
 * Phase 5 — Safety Gate tests
 * Covers: risk classification, approval lifecycle, expiry, context-change,
 * revoke-on-take-control, sanitizeGateParams, and sequence/command escalation.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const toFileUrl = (p) => 'file:///' + String(p).replace(/\\/g, '/');
const GATE = toFileUrl(path.join(ROOT, 'remote-mcp-bridge', 'safety-gate.mjs'));
const {
  RISK,
  classifyRisk,
  requiresApproval,
  fingerprintAction,
  issueApprovalRequest,
  consumeApproval,
  revokeAllApprovals,
  listPendingApprovals,
  sanitizeGateParams,
  GATE_PARAM_KEYS,
} = await import(GATE);

// ── Risk classification ───────────────────────────────────────────────────

test('LOW risk actions pass without approval', () => {
  for (const action of ['Screenshot', 'ScreenInfo', 'GetWindows', 'Scroll', 'computer_observe', 'computer_scroll', 'computer_wait_change']) {
    assert.equal(classifyRisk(action), RISK.LOW, `expected LOW for ${action}`);
    assert.equal(requiresApproval(classifyRisk(action)), false, `${action} should not require approval`);
  }
});

test('MEDIUM risk actions do not require approval', () => {
  for (const action of ['computer_click', 'computer_type', 'computer_focus']) {
    assert.ok(RISK[classifyRisk(action)], `${action} should produce a valid level`);
    assert.equal(requiresApproval(classifyRisk(action)), false, `${action} should not require approval`);
  }
});

test('HIGH risk actions require approval', () => {
  for (const action of ['SendMessage', 'SendEmail', 'UploadFile', 'PublishContent', 'ChangeSettings']) {
    assert.equal(classifyRisk(action), RISK.HIGH, `expected HIGH for ${action}`);
    assert.equal(requiresApproval(classifyRisk(action)), true, `${action} must require approval`);
  }
});

test('CRITICAL risk actions require approval', () => {
  for (const action of ['DeletePermanent', 'MakePayment', 'ChangePermissions', 'ChangeSecuritySystem', 'DestroyData']) {
    assert.equal(classifyRisk(action), RISK.CRITICAL, `expected CRITICAL for ${action}`);
    assert.equal(requiresApproval(classifyRisk(action)), true, `${action} must require approval`);
  }
});

test('Unknown actions default to MEDIUM', () => {
  assert.equal(classifyRisk('totally_unknown_action_xyz'), RISK.MEDIUM);
  assert.equal(requiresApproval(classifyRisk('totally_unknown_action_xyz')), false);
});

test('_riskOverride escalates risk', () => {
  assert.equal(classifyRisk('computer_screenshot', { _riskOverride: 'CRITICAL' }), RISK.CRITICAL);
  assert.equal(requiresApproval(classifyRisk('computer_screenshot', { _riskOverride: 'HIGH' })), true);
});

test('sequence inherits worst inner step risk', () => {
  const params = {
    steps: [
      { action: 'computer_screenshot' },
      { action: 'SendEmail' },
    ],
  };
  const level = classifyRisk('computer_sequence', params);
  assert.equal(level, RISK.HIGH);
  assert.equal(requiresApproval(level), true);
});

test('sequence with CRITICAL step escalates to CRITICAL', () => {
  const params = {
    steps: [
      { action: 'computer_click' },
      { action: 'DeletePermanent' },
    ],
  };
  assert.equal(classifyRisk('computer_sequence', params), RISK.CRITICAL);
});

test('destructive shell command in run_powershell escalates to CRITICAL', () => {
  const level = classifyRisk('run_powershell', { command: 'Remove-Item -Recurse C:\\Users\\target' });
  assert.equal(level, RISK.CRITICAL);
  assert.equal(requiresApproval(level), true);
});

test('write_file with overwrite:true is at least HIGH', () => {
  const level = classifyRisk('write_file', { overwrite: true });
  assert.ok([RISK.HIGH, RISK.CRITICAL].includes(level), `expected HIGH or CRITICAL, got ${level}`);
  assert.equal(requiresApproval(level), true);
});

// ── sanitizeGateParams ────────────────────────────────────────────────────

test('sanitizeGateParams strips gate-only keys', () => {
  const params = { action: 'click', __approvalToken: 'tok', _riskOverride: 'HIGH', x: 10 };
  const clean = sanitizeGateParams(params);
  assert.equal(clean.x, 10);
  assert.equal(clean.action, 'click');
  for (const k of GATE_PARAM_KEYS) {
    assert.ok(!(k in clean), `${k} should be stripped`);
  }
});

test('sanitizeGateParams is a shallow copy, not the same object', () => {
  const params = { a: 1 };
  const clean = sanitizeGateParams(params);
  assert.notStrictEqual(clean, params);
});

// ── Fingerprint ───────────────────────────────────────────────────────────

test('same inputs produce same fingerprint', () => {
  const a = fingerprintAction('click', { x: 10, y: 20 }, 'win1', 'ctx');
  const b = fingerprintAction('click', { x: 10, y: 20 }, 'win1', 'ctx');
  assert.equal(a, b);
});

test('different params produce different fingerprints', () => {
  const a = fingerprintAction('click', { x: 10, y: 20 });
  const b = fingerprintAction('click', { x: 11, y: 20 });
  assert.notEqual(a, b);
});

test('fingerprint is 32 hex chars', () => {
  const f = fingerprintAction('action', {});
  assert.match(f, /^[0-9a-f]{32}$/);
});

// ── Approval lifecycle ────────────────────────────────────────────────────

test('issueApprovalRequest returns a tokenId and expiresAt', () => {
  revokeAllApprovals();
  const { tokenId, expiresAt } = issueApprovalRequest('SendEmail', { to: 'x@y.com' }, null, null, RISK.HIGH);
  assert.ok(typeof tokenId === 'string' && tokenId.length > 10);
  assert.ok(typeof expiresAt === 'number' && expiresAt > Date.now());
});

test('issued token appears in listPendingApprovals', () => {
  revokeAllApprovals();
  const { tokenId } = issueApprovalRequest('SendEmail', { to: 'a@b.com' }, null, null, RISK.HIGH);
  const pending = listPendingApprovals();
  assert.ok(pending.some(p => p.tokenId === tokenId));
});

test('valid token is consumed once and returns ok', () => {
  revokeAllApprovals();
  const action = 'SendEmail';
  const params = { to: 'x@y.com' };
  const { tokenId } = issueApprovalRequest(action, params, null, null, RISK.HIGH);
  const v = consumeApproval(tokenId, action, params, null, null);
  assert.equal(v.ok, true);
});

test('consumed token cannot be used again (single-use)', () => {
  revokeAllApprovals();
  const action = 'SendEmail';
  const params = { to: 'x@y.com' };
  const { tokenId } = issueApprovalRequest(action, params, null, null, RISK.HIGH);
  consumeApproval(tokenId, action, params, null, null);
  const v2 = consumeApproval(tokenId, action, params, null, null);
  assert.equal(v2.ok, false);
  assert.equal(v2.reason, 'token_not_found');
});

test('missing token returns token_not_found', () => {
  revokeAllApprovals();
  const v = consumeApproval('nonexistent-uuid', 'SendEmail', {});
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'token_not_found');
});

test('context change after approval returns context_changed', () => {
  revokeAllApprovals();
  const action = 'SendEmail';
  const paramsIssued = { to: 'x@y.com' };
  const paramsChanged = { to: 'evil@attacker.com' };
  const { tokenId } = issueApprovalRequest(action, paramsIssued, null, null, RISK.HIGH);
  const v = consumeApproval(tokenId, action, paramsChanged, null, null);
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'context_changed');
});

test('expired token returns token_expired', async () => {
  revokeAllApprovals();
  // Directly plant an expired entry by issuing then fast-expiring it via Date manipulation.
  // We mock by injecting a token with expiresAt in the past using issueApprovalRequest then
  // manually advancing via the fact that consumeApproval checks Date.now() > expiresAt.
  // Since we cannot control the TTL from the outside, we re-import with a patched Date.
  const action = 'SendEmail';
  const params = { to: 'x@y.com' };
  const { tokenId } = issueApprovalRequest(action, params, null, null, RISK.HIGH);
  // Mock Date.now to be far in the future.
  const origNow = Date.now;
  Date.now = () => origNow() + 10 * 60 * 1000; // +10 minutes
  try {
    const v = consumeApproval(tokenId, action, params, null, null);
    assert.equal(v.ok, false);
    assert.equal(v.reason, 'token_expired');
  } finally {
    Date.now = origNow;
  }
});

// ── Revoke on user take-control ───────────────────────────────────────────

test('revokeAllApprovals clears all pending tokens', () => {
  for (let i = 0; i < 3; i++) {
    issueApprovalRequest('SendEmail', { to: `u${i}@x.com` }, null, null, RISK.HIGH);
  }
  const { revoked } = revokeAllApprovals();
  assert.ok(revoked >= 3);
  assert.deepEqual(listPendingApprovals(), []);
});

test('after revokeAllApprovals, previously issued token is rejected', () => {
  const action = 'DeletePermanent';
  const params = { target: '/data' };
  const { tokenId } = issueApprovalRequest(action, params, null, null, RISK.CRITICAL);
  revokeAllApprovals();
  const v = consumeApproval(tokenId, action, params, null, null);
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'token_not_found');
});
