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
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';

export const RISK = /** @type {const} */ ({
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL',
});

export const APPROVAL_STATUS = /** @type {const} */ ({
  PENDING: 'pending',
  APPROVED: 'approved',
  CONSUMED: 'consumed',
  EXPIRED: 'expired',
  REVOKED: 'revoked',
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
  computer_blood_status: RISK.LOW,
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
  // Capability-based additions (P1): explicit classification for all Bridge tools
  system_info: RISK.LOW,
  admin_service_security_descriptor: RISK.MEDIUM,
  list_directory: RISK.LOW,
  read_file: RISK.LOW,
  write_file: RISK.MEDIUM,
  create_directory: RISK.LOW,
  run_powershell: RISK.MEDIUM,
  run_powershell_batch: RISK.MEDIUM,
  run_powershell_start: RISK.MEDIUM,
  run_powershell_status: RISK.LOW,
  run_powershell_output: RISK.LOW,
  run_powershell_cancel: RISK.MEDIUM,
  desktop_screenshot: RISK.LOW,
  desktop_click: RISK.MEDIUM,
  desktop_scroll: RISK.LOW,
  desktop_type_text: RISK.MEDIUM,
  desktop_keypress: RISK.MEDIUM,
  edit_block: RISK.MEDIUM,
  replace_content: RISK.MEDIUM,
  replace_in_files: RISK.MEDIUM,
  search_for_pattern: RISK.LOW,
  find_file: RISK.LOW,
  lsp_status: RISK.LOW,
  lsp_start: RISK.LOW,
  lsp_stop: RISK.LOW,
  lsp_document_symbols: RISK.LOW,
  lsp_references: RISK.LOW,
  lsp_rename: RISK.MEDIUM,
  lsp_diagnostics: RISK.LOW,
  lsp_hover: RISK.LOW,
  task_create: RISK.MEDIUM,
  task_list: RISK.LOW,
  task_get: RISK.LOW,
  task_update: RISK.MEDIUM,
  task_cancel: RISK.MEDIUM,
  task_plan_create: RISK.MEDIUM,
  task_step_update: RISK.MEDIUM,
  task_safety_stop_all: RISK.HIGH,
  request_user_input: RISK.LOW,
  skills_list: RISK.LOW,
  skills_get: RISK.LOW,
  skills_search: RISK.LOW,
  skills_reload: RISK.MEDIUM,
  memory_index: RISK.LOW,
  memory_read: RISK.LOW,
  memory_search: RISK.LOW,
  memory_create: RISK.MEDIUM,
  memory_update: RISK.MEDIUM,
  handoff: RISK.MEDIUM,
  handoff_read: RISK.LOW,
  handoff_write: RISK.MEDIUM,
  handoff_complete: RISK.MEDIUM,
  project: RISK.LOW,
  project_overview: RISK.LOW,
  project_architecture: RISK.LOW,
  safety_classify: RISK.LOW,
  safety_request_approval: RISK.LOW,
  safety_consume_approval: RISK.LOW,
  safety_pending_approvals: RISK.LOW,
  safety_list_harnesses: RISK.LOW,
  safety_harness_status: RISK.LOW,
  work_trace: RISK.LOW,
  upstream_status: RISK.LOW,
  computer_emergency_stop: RISK.HIGH,
  computer_take_control: RISK.MEDIUM,
  computer_return_control: RISK.MEDIUM,
};

const RISK_ORDER = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };

/** Destructive PowerShell/text patterns that make a command CRITICAL. */
const DESTRUCTIVE_PATTERN = /\b(?:remove-item|rm\s+-rf|del\s+\/f|rd\s+\/s|format-volume|format\s+c:|drop\s+table|drop\s+database|uninstall-package|uninstall-windowsfeature|cipher\s+\/w|clear-recyclebin|reset-computermachinepassword|set-executionpolicy\s+unrestricted|set-executionpolicy\s+bypass|git\s+reset\s+--hard|git\s+clean\s+-[a-z]*f|git\s+push\s+--force|clear-content|set-content\s+.*-force|stop-process\s+-force|taskkill\s+\/f)\b/i;

/** Internal gate-only parameter keys stripped before handlers and fingerprints. */
export const GATE_PARAM_KEYS = ['__approvalToken', '_riskOverride', '__approvalTarget', '__approvalContext', '__harnessApprovalId'];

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
 * Capability-based fallback risk for actions not explicitly listed in ACTION_RISK_MAP.
 * Infers a base level from the action name's verb/capability keywords.
 * Unknown actions still default to MEDIUM (safest unknown assumption).
 * @param {string} action
 * @returns {'LOW'|'MEDIUM'|'HIGH'|'CRITICAL'}
 */
function capabilityRisk(action) {
  const name = String(action ?? '').toLowerCase();
  if (/delete|destroy|format|wipe|purge|drop|uninstall|reset\s*--hard/.test(name)) return RISK.CRITICAL;
  if (/remove|kill|terminate|cancel_all|stop_all|emergency/.test(name)) return RISK.HIGH;
  if (/read|list|get|status|search|find|observe|screenshot|info|hover|symbols|references|diagnostics/.test(name)) return RISK.LOW;
  return RISK.MEDIUM;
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
  const base = ACTION_RISK_MAP[action] ?? capabilityRisk(action);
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
 * Normalize JSON-compatible values before hashing. Object key order is not
 * semantically meaningful in MCP arguments, while array order is meaningful.
 */
function canonicalizeFingerprintValue(value, seen = new WeakSet(), inArray = false) {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return inArray ? null : undefined;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  if (typeof value === 'bigint') throw new TypeError('BigInt is not valid in approval parameters');
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) throw new TypeError('Circular value is not valid in approval parameters');
  seen.add(value);
  let normalized;
  if (Array.isArray(value)) {
    normalized = value.map(item => canonicalizeFingerprintValue(item, seen, true));
  } else {
    normalized = Object.create(null);
    for (const key of Object.keys(value).sort()) {
      const item = canonicalizeFingerprintValue(value[key], seen, false);
      if (item !== undefined) normalized[key] = item;
    }
  }
  seen.delete(value);
  return normalized;
}

/** Compute a deterministic fingerprint for an action+params+target+context tuple. */
export function fingerprintAction(action, params, target, context) {
  const payload = JSON.stringify(canonicalizeFingerprintValue({
    action,
    params: params ?? {},
    target: target ?? null,
    context: context ?? null,
  }));
  return createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 32);
}

// ── Approval store ─────────────────────────────────────────────────────────

/** @type {Map<string, { tokenId: string, action: string, fingerprint: string, riskLevel: string, status: 'pending'|'approved'|'consumed'|'expired'|'revoked', expiresAt: number, approvedAt: number|null }>} */
const approvalStore = new Map();

function purgeExpiredApprovals(now = Date.now()) {
  for (const [tokenId, entry] of approvalStore) {
    if (now > entry.expiresAt) approvalStore.delete(tokenId);
  }
}

function validateApprovalEntry(tokenId, action, params, target, context) {
  const entry = approvalStore.get(tokenId);
  if (!entry) return { ok: false, reason: 'token_not_found' };
  if (Date.now() > entry.expiresAt) {
    approvalStore.delete(tokenId);
    return { ok: false, reason: 'token_expired' };
  }
  if (fingerprintAction(action, params, target, context) !== entry.fingerprint) {
    approvalStore.delete(tokenId);
    return { ok: false, reason: 'context_changed' };
  }
  return { ok: true, entry };
}

/**
 * Issue a pending approval request. The caller must surface this to the user,
 * confirm it via approveApproval() / safety_consume_approval, and then supply
 * the tokenId to the target tool so consumeApproval() runs once.
 *
 * @returns {{ tokenId: string, fingerprint: string, expiresAt: number, status: 'pending' }}
 */
export function issueApprovalRequest(action, params, target, context, riskLevel) {
  const tokenId = randomUUID();
  const fingerprint = fingerprintAction(action, params, target, context);
  const now = Date.now();
  const expiresAt = now + APPROVAL_TTL_MS;
  approvalStore.set(tokenId, {
    tokenId,
    action,
    fingerprint,
    riskLevel,
    status: APPROVAL_STATUS.PENDING,
    expiresAt,
    approvedAt: null,
  });
  return { tokenId, fingerprint, expiresAt, status: APPROVAL_STATUS.PENDING };
}

/**
 * Verify and mark a pending approval token as user-approved without deleting it.
 * The token stays in the store with status 'approved' until the target tool consumes it once.
 *
 * @param {string} tokenId
 * @param {string} action
 * @param {object} params
 * @param {*} target
 * @param {*} context
 */
export function approveApproval(tokenId, action, params, target, context) {
  const check = validateApprovalEntry(tokenId, action, params, target, context);
  if (!check.ok) return check;
  const { entry } = check;
  if (entry.status !== APPROVAL_STATUS.PENDING) return { ok: false, reason: 'token_already_approved' };
  entry.status = APPROVAL_STATUS.APPROVED;
  entry.approvedAt = Date.now();
  return { ok: true, status: entry.status, expiresAt: entry.expiresAt };
}

/**
 * Attempt to consume an approved token for the target tool call.
 * Only tokens in 'approved' status may pass; pending tokens are rejected without deletion.
 * On success, the token is marked 'consumed' and deleted from the store (single-use).
 *
 * @param {string} tokenId
 * @param {string} action
 * @param {object} params
 * @param {*} target
 * @param {*} context
 */
export function consumeApproval(tokenId, action, params, target, context) {
  const check = validateApprovalEntry(tokenId, action, params, target, context);
  if (!check.ok) return check;
  const { entry } = check;
  if (entry.status !== APPROVAL_STATUS.APPROVED) return { ok: false, reason: 'token_not_approved' };
  entry.status = APPROVAL_STATUS.CONSUMED;
  approvalStore.delete(tokenId);
  return { ok: true, status: entry.status };
}

/** Revoke all pending and approved tokens (called on emergency stop / user take-control). */
export function revokeAllApprovals() {
  const count = approvalStore.size;
  approvalStore.clear();
  return { revoked: count };
}

/** List active (pending or approved, unexpired) approval tokens — for diagnostics. */
export function listActiveApprovals() {
  purgeExpiredApprovals();
  const active = [];
  for (const entry of approvalStore.values()) {
    if (entry.status === APPROVAL_STATUS.PENDING || entry.status === APPROVAL_STATUS.APPROVED) {
      active.push({
        tokenId: entry.tokenId,
        action: entry.action,
        riskLevel: entry.riskLevel,
        status: entry.status,
        expiresAt: entry.expiresAt,
        approvedAt: entry.approvedAt,
      });
    }
  }
  return active;
}

/** List pending (not yet approved, unexpired) approval requests — for diagnostics. */
export function listPendingApprovals() {
  return listActiveApprovals().filter(entry => entry.status === APPROVAL_STATUS.PENDING);
}

// ── Per-Harness credential registry ────────────────────────────────────────

let _harnessRegistryFile = null;
let _harnessPersistError = null;
/** @type {Map<string, { id: string, credentialHash: string, enabled: boolean, createdAt: number, revokedAt: number|null }>} */
const harnessRegistry = new Map();

/** Configure the registry file path. Call once at startup (optional). */
export function configureHarnessRegistry(filePath) {
  _harnessRegistryFile = filePath || null;
  _harnessPersistError = null;
}

function hashCredential(credential) {
  return createHash('sha256').update(String(credential ?? ''), 'utf8').digest('hex');
}

export async function persistHarnessRegistry() {
  if (!_harnessRegistryFile) return { ok: true, skipped: true };
  try {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    await fs.mkdir(path.dirname(_harnessRegistryFile), { recursive: true });
    const data = [...harnessRegistry.values()];
    await fs.writeFile(_harnessRegistryFile, JSON.stringify(data, null, 2), 'utf8');
    _harnessPersistError = null;
    return { ok: true };
  } catch (e) {
    _harnessPersistError = String(e?.message || e);
    process.stderr.write('[harness-registry] persist failed: ' + _harnessPersistError + '\n');
    return { ok: false, error: _harnessPersistError };
  }
}

export async function loadHarnessRegistry() {
  if (!_harnessRegistryFile) return { ok: true, count: 0 };
  try {
    const fs = await import('node:fs/promises');
    const raw = await fs.readFile(_harnessRegistryFile, 'utf8');
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return { ok: false, count: 0, error: 'invalid_format' };
    harnessRegistry.clear();
    let count = 0;
    for (const entry of data) {
      if (entry && typeof entry.id === 'string' && typeof entry.credentialHash === 'string') {
        harnessRegistry.set(entry.id, entry);
        count++;
      }
    }
    return { ok: true, count };
  } catch (e) {
    if (e?.code !== 'ENOENT') process.stderr.write('[harness-registry] load failed: ' + String(e?.message || e) + '\n');
    return { ok: e?.code === 'ENOENT', count: 0, error: e?.code === 'ENOENT' ? null : String(e?.message || e) };
  }
}

export function getHarnessRegistryStatus() {
  return {
    registryFile: _harnessRegistryFile,
    count: harnessRegistry.size,
    lastPersistError: _harnessPersistError,
  };
}

/** Register or update a Harness. Returns the stored record (credential is hashed). */
export function registerHarness(id, credential, { enabled = true } = {}) {
  if (typeof id !== 'string' || !id.trim()) throw new Error('Harness id is required.');
  if (typeof credential !== 'string' || !credential) throw new Error('Harness credential is required.');
  const now = Date.now();
  const existing = harnessRegistry.get(id);
  const record = {
    id,
    credentialHash: hashCredential(credential),
    enabled: Boolean(enabled),
    createdAt: existing?.createdAt ?? now,
    revokedAt: null,
  };
  harnessRegistry.set(id, record);
  void persistHarnessRegistry().then(r => { if (!r.ok) _harnessPersistError = r.error || _harnessPersistError; }).catch(e => { _harnessPersistError = String(e?.message || e); });
  return { id: record.id, enabled: record.enabled, createdAt: record.createdAt };
}

/** Revoke a Harness so it can no longer issue evidence. */
export function revokeHarness(id) {
  const entry = harnessRegistry.get(id);
  if (!entry) return { revoked: false, reason: 'not_found' };
  entry.enabled = false;
  entry.revokedAt = Date.now();
  harnessRegistry.set(id, entry);
  let revokedEvidence = 0;
  for (const [evidenceId, evidence] of evidenceStore) {
    if (evidence.harnessId === id) {
      evidenceStore.delete(evidenceId);
      revokedEvidence++;
    }
  }
  void persistHarnessRegistry().then(r => { if (!r.ok) _harnessPersistError = r.error || _harnessPersistError; }).catch(e => { _harnessPersistError = String(e?.message || e); });
  return { revoked: true, revokedEvidence };
}

/** Return true only if the Harness exists and is enabled. */
export function isHarnessEnabled(id) {
  const entry = harnessRegistry.get(id);
  return Boolean(entry && entry.enabled);
}

/** Verify a supplied credential against the stored hash (constant-time). */
export function verifyHarnessCredential(id, credential) {
  const entry = harnessRegistry.get(id);
  if (!entry || !entry.enabled) return false;
  const supplied = Buffer.from(hashCredential(credential), 'utf8');
  const expected = Buffer.from(entry.credentialHash, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

/** List registered Harnesses (no credentials). */
export function listHarnesses() {
  return [...harnessRegistry.values()].map(({ id, enabled, createdAt, revokedAt }) => ({ id, enabled, createdAt, revokedAt }));
}

// ── Harness approval evidence store ────────────────────────────────────────

/** @type {Map<string, { id: string, harnessId: string, sessionId: string|null, action: string, fingerprint: string, riskLevel: string, expiresAt: number, consumed: boolean }>} */
const evidenceStore = new Map();

function purgeExpiredEvidence(now = Date.now()) {
  for (const [id, entry] of evidenceStore) {
    if (now > entry.expiresAt) evidenceStore.delete(id);
  }
}

/**
 * Issue a single-use approval evidence for a trusted Harness.
 * The caller must have verified the Harness credential before calling this.
 */
export function issueHarnessEvidence({ harnessId, sessionId = null, action, params = {}, target = null, context = null, riskLevel = RISK.HIGH, ttlMs = APPROVAL_TTL_MS } = {}) {
  if (!isHarnessEnabled(harnessId)) return { ok: false, reason: 'harness_not_enabled' };
  if (typeof sessionId !== 'string' || !sessionId.trim()) return { ok: false, reason: 'session_required' };
  const cleanParams = sanitizeGateParams(params);
  const id = randomUUID();
  const fingerprint = fingerprintAction(action, cleanParams, target, context);
  const now = Date.now();
  const expiresAt = now + Math.max(1000, Number(ttlMs) || APPROVAL_TTL_MS);
  evidenceStore.set(id, {
    id,
    harnessId,
    sessionId: sessionId ?? null,
    action,
    fingerprint,
    riskLevel,
    expiresAt,
    consumed: false,
  });
  return { ok: true, evidenceId: id, expiresAt, harnessId, sessionId: sessionId ?? null };
}

/**
 * Verify and consume a Harness evidence. Single-use: deleted on success.
 * Returns { ok, reason?, harnessId?, ... }.
 */
export function consumeHarnessEvidence(evidenceId, { sessionId = null, action, params = {}, target = null, context = null, actualRiskLevel = null } = {}) {
  if (typeof evidenceId !== 'string' || !evidenceId) return { ok: false, reason: 'evidence_missing' };
  const entry = evidenceStore.get(evidenceId);
  if (!entry) return { ok: false, reason: 'evidence_not_found' };
  if (Date.now() > entry.expiresAt) {
    evidenceStore.delete(evidenceId);
    return { ok: false, reason: 'evidence_expired' };
  }
  if (entry.consumed) {
    evidenceStore.delete(evidenceId);
    return { ok: false, reason: 'evidence_replayed' };
  }
  if (!isHarnessEnabled(entry.harnessId)) {
    evidenceStore.delete(evidenceId);
    return { ok: false, reason: 'harness_revoked' };
  }
  if (entry.action !== action) return { ok: false, reason: 'action_mismatch' };
  if (actualRiskLevel && RISK_ORDER[actualRiskLevel] > RISK_ORDER[entry.riskLevel]) {
    evidenceStore.delete(evidenceId);
    return { ok: false, reason: 'risk_downgraded' };
  }
  // Evidence is bound to a live Bridge-issued MCP session. Missing session ids
  // must fail closed just like mismatched ids.
  if (!entry.sessionId || !sessionId || entry.sessionId !== sessionId) {
    return { ok: false, reason: 'session_mismatch' };
  }
  const fp = fingerprintAction(action, sanitizeGateParams(params), target, context);
  if (fp !== entry.fingerprint) {
    evidenceStore.delete(evidenceId);
    return { ok: false, reason: 'context_changed' };
  }
  entry.consumed = true;
  evidenceStore.delete(evidenceId);
  return { ok: true, evidenceId, harnessId: entry.harnessId, sessionId: entry.sessionId, riskLevel: entry.riskLevel };
}

export function revokeAllEvidence() {
  const count = evidenceStore.size;
  evidenceStore.clear();
  return { revoked: count };
}

export function listActiveEvidence() {
  purgeExpiredEvidence();
  const active = [];
  for (const entry of evidenceStore.values()) {
    if (!entry.consumed) active.push({
      evidenceId: entry.id,
      harnessId: entry.harnessId,
      sessionId: entry.sessionId,
      action: entry.action,
      riskLevel: entry.riskLevel,
      expiresAt: entry.expiresAt,
    });
  }
  return active;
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
 * @param {'gate_pass'|'gate_block'|'approval_issued'|'approval_approved'|'approval_consumed'|'approval_expired'|'approval_revoked'|'emergency_stop'} event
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
    description: 'Issue a pending approval token for a HIGH or CRITICAL risk action. Preserve the returned action, target, and context exactly: pass target/context to safety_consume_approval and as __approvalTarget/__approvalContext to the target tool, together with the returned tokenId as __approvalToken.',
    inputSchema: z.object({
      action: z.string().min(1),
      params: z.record(z.string(), z.unknown()).optional(),
      target: z.string().max(1000).optional(),
      context: z.string().max(2000).optional(),
      riskLevel: z.enum(['HIGH', 'CRITICAL']),
      impact: z.string().max(2000).optional(),
    }),
  }, async ({ action, params = {}, target, context, riskLevel, impact }) => {
    const cleanParams = sanitizeGateParams(params);
    const actualRisk = classifyRisk(action, cleanParams);
    if (RISK_ORDER[riskLevel] < RISK_ORDER[actualRisk]) return fail(`Requested approval level ${riskLevel} is below classified risk ${actualRisk}.`);
    if (!requiresApproval(actualRisk)) return fail(`Risk level ${actualRisk} does not require approval.`);
    const effectiveRisk = riskLevel;
    const { tokenId, fingerprint, expiresAt, status } = issueApprovalRequest(action, cleanParams, target, context, effectiveRisk);
    await auditLog('approval_issued', { action, riskLevel: effectiveRisk, tokenId, target, impact });
    return output({
      tokenId,
      status,
      fingerprint,
      action,
      riskLevel: effectiveRisk,
      target: target ?? null,
      context: context ?? null,
      impact: impact ?? null,
      expiresAt: new Date(expiresAt).toISOString(),
      message: effectiveRisk === 'CRITICAL'
        ? `CRITICAL action requires explicit confirmation. Target: ${target ?? 'unknown'}. Impact: ${impact ?? 'unspecified'}. Confirm with safety_consume_approval, then pass tokenId as __approvalToken within 2 minutes.`
        : `HIGH risk action requires user approval. Confirm with safety_consume_approval, then pass tokenId as __approvalToken within 2 minutes.`,
    });
  });

  server.registerTool('safety_consume_approval', {
    title: 'Confirm User Approval Token',
    description: 'Verify and record user approval for a pending HIGH or CRITICAL token without deleting it. The token stays valid (status: approved) until the target tool consumes it once.',
    inputSchema: z.object({
      tokenId: z.string().uuid(),
      action: z.string().min(1),
      params: z.record(z.string(), z.unknown()).optional(),
      target: z.string().max(1000).optional(),
      context: z.string().max(2000).optional(),
    }),
  }, async ({ tokenId, action, params = {}, target, context }) => {
    const cleanParams = sanitizeGateParams(params);
    const result = approveApproval(tokenId, action, cleanParams, target, context);
    if (result.ok) {
      await auditLog('approval_approved', { action, tokenId, target });
      return output({
        ok: true,
        status: result.status,
        tokenId,
        action,
        target: target ?? null,
      context: context ?? null,
        expiresAt: new Date(result.expiresAt).toISOString(),
        message: 'User approval confirmed. Token remains active until consumed once by the target tool.',
      });
    }
    await auditLog(result.reason === 'token_expired' ? 'approval_expired' : 'gate_block', { action, tokenId, reason: result.reason, target });
    return fail(`Approval rejected: ${result.reason}`);
  });

  server.registerTool('safety_pending_approvals', {
    title: 'List Pending Approvals',
    description: 'List all currently active, unexpired approval tokens grouped by pending and approved status.',
    inputSchema: z.object({}),
  }, async () => {
    const active = listActiveApprovals();
    return output({
      pending: active.filter(entry => entry.status === APPROVAL_STATUS.PENDING),
      approved: active.filter(entry => entry.status === APPROVAL_STATUS.APPROVED),
    });
  });

  // Harness credentials are provisioned out-of-band through protected local configuration.
  // Never expose credential registration or revocation as LLM-callable MCP tools.
  server.registerTool('safety_list_harnesses', {
    title: 'List Registered Harnesses',
    description: 'List registered Harness ids and enabled state (credentials are never returned).',
    inputSchema: z.object({}),
  }, async () => {
    return output({ harnesses: listHarnesses() });
  });

  server.registerTool('safety_harness_status', {
    title: 'Harness Registry Status',
    description: 'Show registry file, count, and last persistence error.',
    inputSchema: z.object({}),
  }, async () => {
    return output(getHarnessRegistryStatus());
  });
}
