/**
 * Phase 5 — Approval & Safety Gate
 *
 * Risk levels: LOW | MEDIUM | HIGH | CRITICAL
 * HIGH and CRITICAL require explicit user approval before execution.
 * CRITICAL must surface target + impact details to the caller.
 *
 * Rules:
 * - Approvals are bound to action+parameters+target+context (fingerprint hash).
 * - Each token is single-use and expires after APPROVAL_TTL_MS.
 * - If context changes after approval the token is invalidated automatically.
 * - No auto-entry of passwords or OTPs.
 * - Every gate decision is written to an append-only audit log.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

export const RISK = /** @type {const} */ ({
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL',
});

/** How long an unused approval token stays valid (ms). */
const APPROVAL_TTL_MS = 2 * 60 * 1000; // 2 minutes

// ── Risk classification ────────────────────────────────────────────────────

/** @type {Record<string, 'LOW'|'MEDIUM'|'HIGH'|'CRITICAL'>} */
const ACTION_RISK_MAP = {
  // LOW
  Screenshot: RISK.LOW,
  ScreenInfo: RISK.LOW,
  AccessibilityTree: RISK.LOW,
  GetWindows: RISK.LOW,
  GetForegroundWindow: RISK.LOW,
  OverlayClear: RISK.LOW,
  computer_observe: RISK.LOW,
  computer_context: RISK.LOW,
  computer_get_windows: RISK.LOW,
  computer_window_info: RISK.LOW,
  computer_wait_change: RISK.LOW,
  computer_watch: RISK.LOW,
  computer_latest_frame: RISK.LOW,
  computer_feedback_status: RISK.LOW,
  computer_stream_status: RISK.LOW,
  computer_control_status: RISK.LOW,
  Scroll: RISK.LOW,
  computer_scroll: RISK.LOW,
  // MEDIUM
  Click: RISK.MEDIUM,
  computer_click: RISK.MEDIUM,
  TypeText: RISK.MEDIUM,
  computer_type: RISK.MEDIUM,
  FocusWindow: RISK.MEDIUM,
  RestoreWindow: RISK.MEDIUM,
  computer_focus: RISK.MEDIUM,
  computer_key: RISK.MEDIUM,
  computer_sequence: RISK.MEDIUM,
  computer_move: RISK.MEDIUM,
  // HIGH
  SendMessage: RISK.HIGH,
  SendEmail: RISK.HIGH,
  UploadFile: RISK.HIGH,
  PublishContent: RISK.HIGH,
  ChangeSettings: RISK.HIGH,
  // CRITICAL
  DeletePermanent: RISK.CRITICAL,
  MakePayment: RISK.CRITICAL,
  ChangePermissions: RISK.CRITICAL,
  ChangeSecuritySystem: RISK.CRITICAL,
  DestroyData: RISK.CRITICAL,
};

const RISK_ORDER = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };

/** Destructive PowerShell/text patterns that make a command CRITICAL. */
const DESTRUCTIVE_PATTERN = /\b(?:remove-item|rm\s+-rf|del\s+\/f|rd\s+\/s|format-volume|format\s+c:|drop\s+table|drop\s+database|uninstall-package|uninstall-windowsfeature|cipher\s+\/w|clear-recyclebin|reset-computermachinepassword|set-executionpolicy\s+unrestricted|set-executionpolicy\s+bypass)\b/i;

/** Internal gate-only parameter keys stripped before handlers and fingerprints. */
export const GATE_PARAM_KEYS = ['__approvalToken', '_riskOverride', '__approvalTarget', '__approvalContext'];

/** Return a shallow copy of params without gate-only keys. */
export function sanitizeGateParams(params = {}) {
  const out = {};
  for (const [k, v] of Object.entries(params || {})) {
    if (!GATE_PARAM_KEYS.includes(k)) out[k] = v;
  }
  return out;
}

/** Take the highest risk level among the desktop actions inside a sequence param. */
function sequenceRisk(params) {
  const steps = Array.isArray(params?.steps) ? params.steps
    : Array.isArray(params?.actions) ? params.actions
    : Array.isArray(params?.sequence) ? params.sequence
    : [];
  let worst = RISK.LOW;
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const action = typeof step.action === 'string' ? step.action : (typeof step.name === 'string' ? step.name : null);
    if (!action) continue;
    const level = ACTION_RISK_MAP[action] ?? RISK.MEDIUM;
    if (RISK_ORDER[level] > RISK_ORDER[worst]) worst = level;
  }
  return worst;
}

/** Text that travels with a tool call and may carry destructive intent. */
function collectCommandText(params = {}) {
  const parts = [];
  if (typeof params.command === 'string') parts.push(params.command);
  if (Array.isArray(params.commands)) parts.push(params.commands.filter(c => typeof c === 'string').join('\n'));
  if (typeof params.text === 'string') parts.push(params.text);
  return parts.join('\n');
}

/**
 * Classify the risk level of an action.
 * Unknown actions default to MEDIUM (safest unknown assumption).
 * Params are inspected so that sequences, destructive command text and
 * overwriting writes raise the level even when the tool name alone looks safe.
 * @param {string} action
 * @param {object} [params]
 * @returns {'LOW'|'MEDIUM'|'HIGH'|'CRITICAL'}
 */
export function classifyRisk(action, params = {}) {
  params = params ?? {};
  // Explicit override via params._riskOverride (must be a valid level)
  if (params._riskOverride && RISK[params._riskOverride]) {
    return RISK[params._riskOverride];
  }
  const base = ACTION_RISK_MAP[action] ?? RISK.MEDIUM;
  let level = base;
  // Sequences inherit the worst risk of their inner desktop actions.
  if (action === 'computer_sequence' || Array.isArray(params.steps) || Array.isArray(params.actions) || Array.isArray(params.sequence)) {
    const seq = sequenceRisk(params);
    if (RISK_ORDER[seq] > RISK_ORDER[level]) level = seq;
  }
  // Destructive shell text escalates straight to CRITICAL.
  const cmdText = collectCommandText(params);
  if (cmdText && DESTRUCTIVE_PATTERN.test(cmdText)) level = RISK.CRITICAL;
  // Overwriting a file can destroy user work.
  if ((action === 'write_file' || action === 'WriteFile') && params.overwrite === true && RISK_ORDER[level] < RISK_ORDER[RISK.HIGH]) {
    level = RISK.HIGH;
  }
  return level;
}

/**
 * Returns true when the risk level requires explicit user approval.
 * @param {'LOW'|'MEDIUM'|'HIGH'|'CRITICAL'} level
 */
export function requiresApproval(level) {
  return level === RISK.HIGH || level === RISK.CRITICAL;
}

// ── Fingerprinting ─────────────────────────────────────────────────────────

/**
 * Compute a deterministic fingerprint for an action+params+target+context tuple.
 * The fingerprint is used to bind an approval token to exactly that call.
 */
export function fingerprintAction(action, params, target, context) {
  const payload = JSON.stringify({ action, params: params ?? {}, target: target ?? null, context: context ?? null });
  return createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 32);
}

// ── Approval store ─────────────────────────────────────────────────────────

/** @type {Map<string, { tokenId: string, fingerprint: string, riskLevel: string, createdAt: number, expiresAt: number, used: boolean }>} */
const approvalStore = new Map();

/**
 * Issue a pending approval request.  The caller must surface this to the user
 * through its own channel (e.g. MCP tool response) and then supply the tokenId
 * back via consumeApproval() when the user confirms.
 *
 * @returns {{ tokenId: string, fingerprint: string, expiresAt: number }}
 */
export function issueApprovalRequest(action, params, target, context, riskLevel) {
  const tokenId = randomUUID();
  const fingerprint = fingerprintAction(action, params, target, context);
  const now = Date.now();
  approvalStore.set(tokenId, {
    tokenId,
    fingerprint,
    riskLevel,
    createdAt: now,
    expiresAt: now + APPROVAL_TTL_MS,
    used: false,
  });
  return { tokenId, fingerprint, expiresAt: now + APPROVAL_TTL_MS };
}

/**
 * Attempt to consume an approval token for the given action call.
 * Returns { ok: true } when consumed, or { ok: false, reason } on failure.
 *
 * @param {string} tokenId
 * @param {string} action
 * @param {object} params
 * @param {*} target
 * @param {*} context
 */
export function consumeApproval(tokenId, action, params, target, context) {
  const entry = approvalStore.get(tokenId);
  if (!entry) return { ok: false, reason: 'token_not_found' };
  if (entry.used) return { ok: false, reason: 'token_already_used' };
  if (Date.now() > entry.expiresAt) {
    approvalStore.delete(tokenId);
    return { ok: false, reason: 'token_expired' };
  }
  const fingerprint = fingerprintAction(action, params, target, context);
  if (fingerprint !== entry.fingerprint) {
    approvalStore.delete(tokenId);
    return { ok: false, reason: 'context_changed' };
  }
  entry.used = true;
  approvalStore.delete(tokenId);
  return { ok: true };
}

/** Revoke all tokens (called on emergency stop / user take-control). */
export function revokeAllApprovals() {
  const count = approvalStore.size;
  approvalStore.clear();
  return { revoked: count };
}

/** List pending (unused, not expired) approval requests — for diagnostics. */
export function listPendingApprovals() {
  const now = Date.now();
  const pending = [];
  for (const entry of approvalStore.values()) {
    if (!entry.used && now <= entry.expiresAt) {
      pending.push({ tokenId: entry.tokenId, riskLevel: entry.riskLevel, expiresAt: entry.expiresAt });
    }
  }
  return pending;
}

// ── Audit log ──────────────────────────────────────────────────────────────

let _auditLogFile = null;

/** Configure the audit log file path. Call once at startup. */
export function configureAuditLog(filePath) {
  _auditLogFile = filePath;
}

/**
 * Append one record to the audit log.  Non-blocking — errors are silently swallowed
 * so audit never interrupts execution.
 *
 * @param {'gate_pass'|'gate_block'|'approval_issued'|'approval_consumed'|'approval_expired'|'approval_revoked'|'emergency_stop'} event
 * @param {object} detail
 */
export async function auditLog(event, detail) {
  const record = JSON.stringify({
    at: new Date().toISOString(),
    event,
    ...detail,
  });
  if (_auditLogFile) {
    try {
      await fs.mkdir(path.dirname(_auditLogFile), { recursive: true });
      await fs.appendFile(_auditLogFile, record + '\n', 'utf8');
    } catch {
      // Audit log failure must never block execution.
    }
  }
}

// ── MCP tool registration ──────────────────────────────────────────────────

/**
 * Register safety-gate MCP tools on the given server.
 *
 * @param {import('@modelcontextprotocol/server').McpServer} server
 * @param {{ schema: typeof import('zod/v4'), dataRoot: string }} opts
 */
export function registerSafetyGateTools(server, { schema: z, dataRoot }) {
  // Only configure the audit log here if it hasn't been configured by the caller already.
  if (!_auditLogFile && dataRoot) configureAuditLog(path.join(dataRoot, 'audit.jsonl'));

  const output = value => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });
  const fail = message => ({ isError: true, content: [{ type: 'text', text: message }] });

  server.registerTool('safety_classify', {
    title: 'Classify Action Risk',
    description: 'Return the risk level of a desktop action and whether it requires user approval.',
    inputSchema: z.object({
      action: z.string().min(1),
      params: z.record(z.string(), z.unknown()).optional(),
    }),
  }, async ({ action, params = {} }) => {
    const level = classifyRisk(action, params);
    const needsApproval = requiresApproval(level);
    await auditLog('gate_pass', { action, riskLevel: level, needsApproval });
    return output({ action, riskLevel: level, requiresApproval: needsApproval });
  });

  server.registerTool('safety_request_approval', {
    title: 'Request Approval for High/Critical Action',
    description: 'Issue an approval token for a HIGH or CRITICAL risk action. Present the returned tokenId and details to the user. The user must confirm before the action runs.',
    inputSchema: z.object({
      action: z.string().min(1),
      params: z.record(z.string(), z.unknown()).optional(),
      target: z.string().max(1000).optional(),
      context: z.string().max(2000).optional(),
      riskLevel: z.enum(['HIGH', 'CRITICAL']),
      impact: z.string().max(2000).optional(),
    }),
  }, async ({ action, params = {}, target, context, riskLevel, impact }) => {
    const actualRisk = classifyRisk(action, params);
    const rank = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };
    if (rank[riskLevel] < rank[actualRisk]) return fail(`Requested approval level ${riskLevel} is below classified risk ${actualRisk}.`);
    if (!requiresApproval(actualRisk)) return fail(`Risk level ${actualRisk} does not require approval.`);
    const effectiveRisk = rank[riskLevel] > rank[actualRisk] ? riskLevel : actualRisk;
    const { tokenId, fingerprint, expiresAt } = issueApprovalRequest(action, params, target, context, effectiveRisk);
    await auditLog('approval_issued', { action, riskLevel: effectiveRisk, tokenId, target, impact });
    return output({
      tokenId,
      fingerprint,
      action,
      riskLevel: effectiveRisk,
      target: target ?? null,
      impact: impact ?? null,
      expiresAt: new Date(expiresAt).toISOString(),
      message: effectiveRisk === 'CRITICAL'
        ? `CRITICAL action requires explicit confirmation. Target: ${target ?? 'unknown'}. Impact: ${impact ?? 'unspecified'}. Approve with tokenId within 2 minutes.`
        : `HIGH risk action requires user approval. Approve with tokenId within 2 minutes.`,
    });
  });

  server.registerTool('safety_consume_approval', {
    title: 'Consume Approval Token',
    description: 'Validate and consume an approval token before executing a HIGH or CRITICAL action. Fails if the token is expired, already used, or the context has changed.',
    inputSchema: z.object({
      tokenId: z.string().uuid(),
      action: z.string().min(1),
      params: z.record(z.string(), z.unknown()).optional(),
      target: z.string().max(1000).optional(),
      context: z.string().max(2000).optional(),
    }),
  }, async ({ tokenId, action, params = {}, target, context }) => {
    const result = consumeApproval(tokenId, action, params, target, context);
    if (result.ok) {
      await auditLog('approval_consumed', { action, tokenId, target });
      return output({ ok: true, action, target });
    }
    await auditLog('gate_block', { action, tokenId, reason: result.reason, target });
    return fail(`Approval rejected: ${result.reason}`);
  });

  server.registerTool('safety_pending_approvals', {
    title: 'List Pending Approvals',
    description: 'List all currently pending, unexpired approval tokens.',
    inputSchema: z.object({}),
  }, async () => output({ pending: listPendingApprovals() }));
}
