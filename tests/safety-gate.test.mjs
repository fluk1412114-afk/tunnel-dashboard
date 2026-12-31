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
  APPROVAL_STATUS,
  classifyRisk,
  requiresApproval,
  fingerprintAction,
  issueApprovalRequest,
  approveApproval,
  consumeApproval,
  revokeAllApprovals,
  listPendingApprovals,
  listActiveApprovals,
  registerSafetyGateTools,
  sanitizeGateParams,
  GATE_PARAM_KEYS,
} = await import(GATE);

// ── Risk classification ───────────────────────────────────────────────────

test('LOW risk actions pass without approval', () => {
  for (const action of ['Screenshot', 'ScreenInfo', 'GetWindows', 'Scroll', 'computer_observe', 'computer_scroll', 'computer_wait_change', 'computer_blood_status']) {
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

test('issueApprovalRequest returns a pending tokenId and expiresAt', () => {
  revokeAllApprovals();
  const { tokenId, expiresAt, status } = issueApprovalRequest('SendEmail', { to: 'x@y.com' }, null, null, RISK.HIGH);
  assert.ok(typeof tokenId === 'string' && tokenId.length > 10);
  assert.ok(typeof expiresAt === 'number' && expiresAt > Date.now());
  assert.equal(status, APPROVAL_STATUS.PENDING);
});

test('issued token appears in listPendingApprovals', () => {
  revokeAllApprovals();
  const { tokenId } = issueApprovalRequest('SendEmail', { to: 'a@b.com' }, null, null, RISK.HIGH);
  const pending = listPendingApprovals();
  assert.ok(pending.some(p => p.tokenId === tokenId && p.status === APPROVAL_STATUS.PENDING));
});

test('pending (unapproved) token cannot be consumed by target tool and stays pending', () => {
  revokeAllApprovals();
  const action = 'SendEmail';
  const params = { to: 'x@y.com' };
  const { tokenId } = issueApprovalRequest(action, params, null, null, RISK.HIGH);
  const blocked = consumeApproval(tokenId, action, params, null, null);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'token_not_approved');
  assert.ok(listPendingApprovals().some(p => p.tokenId === tokenId && p.status === APPROVAL_STATUS.PENDING));
});

test('approved token remains in store until target tool consumes it once (HIGH)', () => {
  revokeAllApprovals();
  const action = 'SendEmail';
  const params = { to: 'x@y.com' };
  const { tokenId } = issueApprovalRequest(action, params, 'inbox', 'ctx-1', RISK.HIGH);

  const approved = approveApproval(tokenId, action, params, 'inbox', 'ctx-1');
  assert.equal(approved.ok, true);
  assert.equal(approved.status, APPROVAL_STATUS.APPROVED);
  assert.ok(!listPendingApprovals().some(p => p.tokenId === tokenId));
  assert.ok(listActiveApprovals().some(p => p.tokenId === tokenId && p.status === APPROVAL_STATUS.APPROVED));

  // Double confirmation must fail without deleting the approved token.
  const secondApprove = approveApproval(tokenId, action, params, 'inbox', 'ctx-1');
  assert.equal(secondApprove.ok, false);
  assert.equal(secondApprove.reason, 'token_already_approved');

  const consumed = consumeApproval(tokenId, action, params, 'inbox', 'ctx-1');
  assert.equal(consumed.ok, true);
  assert.equal(consumed.status, APPROVAL_STATUS.CONSUMED);
  assert.ok(!listActiveApprovals().some(p => p.tokenId === tokenId));
});

test('CRITICAL action works once after explicit approval', () => {
  revokeAllApprovals();
  const action = 'DeletePermanent';
  const params = { target: '/important' };
  const { tokenId } = issueApprovalRequest(action, params, '/important', 'confirm-critical', RISK.CRITICAL);

  const approved = approveApproval(tokenId, action, params, '/important', 'confirm-critical');
  assert.equal(approved.ok, true);
  assert.equal(approved.status, APPROVAL_STATUS.APPROVED);

  const consumed = consumeApproval(tokenId, action, params, '/important', 'confirm-critical');
  assert.equal(consumed.ok, true);
  assert.equal(consumed.status, APPROVAL_STATUS.CONSUMED);

  const replay = consumeApproval(tokenId, action, params, '/important', 'confirm-critical');
  assert.equal(replay.ok, false);
  assert.equal(replay.reason, 'token_not_found');
});

test('consumed token cannot be used again (single-use)', () => {
  revokeAllApprovals();
  const action = 'SendEmail';
  const params = { to: 'x@y.com' };
  const { tokenId } = issueApprovalRequest(action, params, null, null, RISK.HIGH);
  assert.equal(approveApproval(tokenId, action, params, null, null).ok, true);
  assert.equal(consumeApproval(tokenId, action, params, null, null).ok, true);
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

test('params change after approval returns context_changed and removes token', () => {
  revokeAllApprovals();
  const action = 'SendEmail';
  const paramsIssued = { to: 'x@y.com' };
  const paramsChanged = { to: 'evil@attacker.com' };
  const { tokenId } = issueApprovalRequest(action, paramsIssued, null, null, RISK.HIGH);
  assert.equal(approveApproval(tokenId, action, paramsIssued, null, null).ok, true);
  const v = consumeApproval(tokenId, action, paramsChanged, null, null);
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'context_changed');
  assert.equal(consumeApproval(tokenId, action, paramsIssued, null, null).ok, false);
});

test('target or context change after approval returns context_changed', () => {
  revokeAllApprovals();
  const action = 'write_file';
  const params = { path: 'a.txt', content: 'ok', overwrite: true };

  const reqTarget = issueApprovalRequest(action, params, 'a.txt', 'ctx-a', RISK.HIGH);
  assert.equal(approveApproval(reqTarget.tokenId, action, params, 'a.txt', 'ctx-a').ok, true);
  const badTarget = consumeApproval(reqTarget.tokenId, action, params, 'b.txt', 'ctx-a');
  assert.equal(badTarget.ok, false);
  assert.equal(badTarget.reason, 'context_changed');

  const reqCtx = issueApprovalRequest(action, params, 'a.txt', 'ctx-a', RISK.HIGH);
  assert.equal(approveApproval(reqCtx.tokenId, action, params, 'a.txt', 'ctx-a').ok, true);
  const badCtx = consumeApproval(reqCtx.tokenId, action, params, 'a.txt', 'ctx-b');
  assert.equal(badCtx.ok, false);
  assert.equal(badCtx.reason, 'context_changed');
});

test('expired token returns token_expired on both approve and consume', async () => {
  revokeAllApprovals();
  const action = 'SendEmail';
  const params = { to: 'x@y.com' };
  const req1 = issueApprovalRequest(action, params, null, null, RISK.HIGH);
  const req2 = issueApprovalRequest(action, params, null, null, RISK.HIGH);
  assert.equal(approveApproval(req2.tokenId, action, params, null, null).ok, true);

  const origNow = Date.now;
  Date.now = () => origNow() + 10 * 60 * 1000; // +10 minutes
  try {
    const vApprove = approveApproval(req1.tokenId, action, params, null, null);
    assert.equal(vApprove.ok, false);
    assert.equal(vApprove.reason, 'token_expired');

    const vConsume = consumeApproval(req2.tokenId, action, params, null, null);
    assert.equal(vConsume.ok, false);
    assert.equal(vConsume.reason, 'token_expired');
  } finally {
    Date.now = origNow;
  }
});

test('approving or consuming one request does not affect another request', () => {
  revokeAllApprovals();
  const reqA = issueApprovalRequest('write_file', { path: 'a.txt', overwrite: true }, 'a.txt', 'ctx-a', RISK.HIGH);
  const reqB = issueApprovalRequest('write_file', { path: 'b.txt', overwrite: true }, 'b.txt', 'ctx-b', RISK.HIGH);

  assert.equal(approveApproval(reqA.tokenId, 'write_file', { path: 'a.txt', overwrite: true }, 'a.txt', 'ctx-a').ok, true);
  assert.equal(consumeApproval(reqB.tokenId, 'write_file', { path: 'b.txt', overwrite: true }, 'b.txt', 'ctx-b').reason, 'token_not_approved');
  assert.equal(consumeApproval(reqA.tokenId, 'write_file', { path: 'a.txt', overwrite: true }, 'a.txt', 'ctx-a').ok, true);

  // reqB must still be pending and usable once approved.
  assert.ok(listPendingApprovals().some(p => p.tokenId === reqB.tokenId));
  assert.equal(approveApproval(reqB.tokenId, 'write_file', { path: 'b.txt', overwrite: true }, 'b.txt', 'ctx-b').ok, true);
  assert.equal(consumeApproval(reqB.tokenId, 'write_file', { path: 'b.txt', overwrite: true }, 'b.txt', 'ctx-b').ok, true);
});

// ── Revoke on emergency stop / user take-control ──────────────────────────

test('revokeAllApprovals clears all pending and approved tokens', () => {
  revokeAllApprovals();
  const reqPending = issueApprovalRequest('SendEmail', { to: 'u0@x.com' }, null, null, RISK.HIGH);
  const reqApproved = issueApprovalRequest('SendEmail', { to: 'u1@x.com' }, null, null, RISK.HIGH);
  issueApprovalRequest('SendEmail', { to: 'u2@x.com' }, null, null, RISK.HIGH);
  assert.equal(approveApproval(reqApproved.tokenId, 'SendEmail', { to: 'u1@x.com' }, null, null).ok, true);

  const { revoked } = revokeAllApprovals();
  assert.equal(revoked, 3);
  assert.deepEqual(listPendingApprovals(), []);
  assert.deepEqual(listActiveApprovals(), []);
  assert.equal(consumeApproval(reqApproved.tokenId, 'SendEmail', { to: 'u1@x.com' }, null, null).ok, false);
  assert.equal(approveApproval(reqPending.tokenId, 'SendEmail', { to: 'u0@x.com' }, null, null).ok, false);
});

test('after revokeAllApprovals, previously approved token is rejected', () => {
  revokeAllApprovals();
  const action = 'DeletePermanent';
  const params = { target: '/data' };
  const { tokenId } = issueApprovalRequest(action, params, null, null, RISK.CRITICAL);
  assert.equal(approveApproval(tokenId, action, params, null, null).ok, true);
  revokeAllApprovals();
  const v = consumeApproval(tokenId, action, params, null, null);
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'token_not_found');
});

// ── MCP tool registration & lifecycle ─────────────────────────────────────

test('registerSafetyGateTools wires safety_request_approval -> safety_consume_approval without double consumption', async () => {
  revokeAllApprovals();
  const { createRequire } = await import('node:module');
  const require = createRequire(path.join(ROOT, 'remote-mcp-bridge', 'package.json'));
  const z = require('zod/v4');
  const handlers = new Map();
  const server = { registerTool: (name, _config, handler) => handlers.set(name, handler) };
  registerSafetyGateTools(server, { schema: z, dataRoot: '' });

  for (const name of ['safety_classify', 'safety_request_approval', 'safety_consume_approval', 'safety_pending_approvals']) {
    assert.ok(handlers.has(name), `missing tool ${name}`);
  }

  // _riskOverride: LOW must not downgrade a CRITICAL command in safety_request_approval.
  const downgrade = await handlers.get('safety_request_approval')({
    action: 'run_powershell',
    params: { command: 'Remove-Item -Recurse C:\\temp\\x', _riskOverride: 'LOW' },
    riskLevel: 'HIGH',
  });
  assert.equal(downgrade.isError, true);

  const req = await handlers.get('safety_request_approval')({
    action: 'write_file',
    params: { path: 'demo.txt', content: 'ok', overwrite: true },
    target: 'demo.txt',
    context: 'unit-test',
    riskLevel: 'HIGH',
  });
  assert.ok(!req.isError);
  const reqData = JSON.parse(req.content[0].text);
  assert.equal(reqData.status, APPROVAL_STATUS.PENDING);

  const listedBefore = JSON.parse((await handlers.get('safety_pending_approvals')({})).content[0].text);
  assert.ok(listedBefore.pending.some(p => p.tokenId === reqData.tokenId));
  assert.equal(listedBefore.approved.length, 0);

  const confirm = await handlers.get('safety_consume_approval')({
    tokenId: reqData.tokenId,
    action: 'write_file',
    params: { path: 'demo.txt', content: 'ok', overwrite: true },
    target: 'demo.txt',
    context: 'unit-test',
  });
  assert.ok(!confirm.isError);
  const confirmData = JSON.parse(confirm.content[0].text);
  assert.equal(confirmData.ok, true);
  assert.equal(confirmData.status, APPROVAL_STATUS.APPROVED);

  const listedAfter = JSON.parse((await handlers.get('safety_pending_approvals')({})).content[0].text);
  assert.equal(listedAfter.pending.length, 0);
  assert.ok(listedAfter.approved.some(p => p.tokenId === reqData.tokenId && p.status === APPROVAL_STATUS.APPROVED));

  // Target tool consumes the approved token exactly once.
  const consumed = consumeApproval(reqData.tokenId, 'write_file', { path: 'demo.txt', content: 'ok', overwrite: true }, 'demo.txt', 'unit-test');
  assert.equal(consumed.ok, true);
  assert.equal(consumed.status, APPROVAL_STATUS.CONSUMED);
  const replay = consumeApproval(reqData.tokenId, 'write_file', { path: 'demo.txt', content: 'ok', overwrite: true }, 'demo.txt', 'unit-test');
  assert.equal(replay.ok, false);
});
