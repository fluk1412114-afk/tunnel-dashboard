import path from 'node:path';
import { createHash } from 'node:crypto';
import { DEFAULT_SCREENSHOT_MAX_WIDTH, getScreenshotGeometry, screenshotToPhysicalPoint } from './desktop-coordinates.mjs';
import { isObservationAction } from './shared-control-policy.mjs';
import { captureContext, findElement, verifyTargetBeforeAction } from './context-engine.mjs';

// ── Phase 3: Outcome taxonomy ────────────────────────────────────────────────
/**
 * Standard outcome codes for action verification.
 *   success_verified    — action completed and post-checks confirm expected state
 *   success_unverified  — action completed but post-checks inconclusive
 *   failed              — action did not complete
 *   timeout             — action did not complete within the time limit
 *   cancelled           — user took control or emergency stop
 *   recovery_required   — post-checks found an unexpected state; manual review needed
 */
export const ACTION_OUTCOMES = Object.freeze({
  SUCCESS_VERIFIED:   'success_verified',
  SUCCESS_UNVERIFIED: 'success_unverified',
  FAILED:             'failed',
  TIMEOUT:            'timeout',
  CANCELLED:          'cancelled',
  RECOVERY_REQUIRED:  'recovery_required'
});

// Actions whose effects cannot be observed in the same screen state (send, pay, delete).
// Frame-hash equality after these does NOT mean failure; re-attempting them is blocked.
const NON_IDEMPOTENT_ACTIONS = new Set([
  'SendEmail', 'SubmitForm', 'DeleteFile', 'DeleteRecord',
  'Pay', 'Purchase', 'SendMessage', 'Upload', 'Publish'
]);

/** Classify an outcome from before/after UIA+foreground snapshots.
 *  frameChanged: boolean — whether the frame hash changed
 *  uiaDiff: object|null  — from diffUiaSnapshots
 *  windowDiff: object    — { same: bool, before: obj, after: obj }
 *  actionError: Error|null
 */
export function classifyOutcome({ frameChanged, uiaDiff, windowDiff, actionError, timedOut, cancelled }) {
  if (cancelled) return ACTION_OUTCOMES.CANCELLED;
  if (timedOut)  return ACTION_OUTCOMES.TIMEOUT;
  if (actionError) return ACTION_OUTCOMES.FAILED;
  // Meaningful UIA change detected => verified
  if (uiaDiff?.changed) return ACTION_OUTCOMES.SUCCESS_VERIFIED;
  // Frame changed but no UIA diff (pure visual app) => unverified but successful
  if (frameChanged) return ACTION_OUTCOMES.SUCCESS_UNVERIFIED;
  // No change at all — could still be correct (e.g. scrolled to end, already focused)
  return ACTION_OUTCOMES.SUCCESS_UNVERIFIED;
}

/** Diff two minimal UIA snapshots (arrays of { name, type, automationId, bounds }).
 *  Returns { changed: bool, added: number, removed: number, modified: number }. */
export function diffUiaSnapshots(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after)) return { changed: false, added: 0, removed: 0, modified: 0 };
  const key = el => `${el.type}|${el.automationId || el.name}`;
  const beforeMap = new Map(before.map(el => [key(el), el]));
  const afterMap  = new Map(after.map(el => [key(el), el]));
  let added = 0; let removed = 0; let modified = 0;
  for (const [k, el] of afterMap) {
    if (!beforeMap.has(k)) added++;
    else if (JSON.stringify(el.bounds) !== JSON.stringify(beforeMap.get(k).bounds)) modified++;
  }
  for (const k of beforeMap.keys()) { if (!afterMap.has(k)) removed++; }
  return { changed: added + removed + modified > 0, added, removed, modified };
}

/** Extract a lightweight element list from a raw AccessibilityTree result for diffing. */
export function extractUiaElements(rawTree) {
  if (!rawTree) return [];
  try {
    const data = typeof rawTree === 'string' ? JSON.parse(rawTree) : rawTree;
    const flat = [];
    const walk = node => {
      if (!node) return;
      flat.push({ name: String(node.name || ''), type: String(node.controlType || node.type || ''), automationId: String(node.automationId || ''), bounds: node.bounds || null });
      if (Array.isArray(node.children)) node.children.forEach(walk);
    };
    // Worker AccessibilityTree returns { nodes: [...] }; also accept a bare array or legacy { children }.
    const roots = Array.isArray(data) ? data : (Array.isArray(data.nodes) ? data.nodes : [data]);
    roots.forEach(walk);
    return flat;
  } catch { return []; }
}

function textResult(value) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}
function errorResult(error) {
  return { isError: true, content: [{ type: 'text', text: String(error?.message || error) }] };
}
function isControlCancellation(error) {
  return /user (?:has taken control|took control)|action cancelled: user took control/i.test(String(error?.message || error));
}

export function registerComputerTools({ server, z, desktopAction, fs, os, enabled = true, screenStream = null, captureJpeg = null, control = null, bloodApi = null }) {
  if (!enabled) return { enabled: false };
  const controlApi = control || {
    status: () => ({ owner: 'NONE', generation: 0, changedAt: null, reason: '', lastUserInputAt: null, sessionActive: false, guardActive: false }),
    takeControl: () => { throw new Error('Control guard is not available.'); },
    returnControl: () => { throw new Error('Control guard is not available.'); },
    emergencyStop: () => { throw new Error('Control guard is not available.'); },
    setSessionActive: () => {},
    ensureAiAllowed: () => {},
    captureToken: () => ({ generation: 0 })
  };
  const captureControlToken = () => (typeof controlApi.captureToken === 'function' ? controlApi.captureToken() : { generation: controlApi.status?.().generation ?? 0 });
  const stream = () => screenStream || {
    start: () => { throw new Error('Screen stream server is not available. Check Bridge startup logs.'); },
    stop: () => ({ available: false, active: false, subscribers: 0 }),
    snapshot: () => ({ available: false, active: false, subscribers: 0 }),
    latest: () => null,
    refresh: async () => null
  };
  const remoteVisionInfo = () => ({
    available: process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP !== '0' && (!process.env.TUNNEL_DASHBOARD_INSTANCE_ID || process.env.TUNNEL_DASHBOARD_INSTANCE_ID === 'legacy'),
    gatewayPort: Number(process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP_PORT || 38472),
    statusPath: '/vision/status', latestPath: '/vision/latest', streamPath: '/vision/stream',
    authentication: 'Claude Connector Bearer token'
  });
  let session = null;
  let sessionSequence = 0;
  let originWindow = null;
  const requireSession = () => {
    if (!session?.active) throw new Error('Computer session is not active. Call computer_start first.');
    return session;
  };
  // Keep perception fully idle until a tool explicitly requests visual context.
  // Background mode is on-demand and does not launch the native continuous capture worker.
  const ensureOnDemandPerception = () => {
    const current = stream().snapshot?.() ?? { active: false };
    if (!current.active) return stream().start({ fps: 2, quality: 45, maxWidth: 960, background: true, adaptiveFps: false });
    return current;
  };
  const capture = async () => {
    const file = path.join(os.tmpdir(), `td-computer-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.png`);
    try {
      await desktopAction('Screenshot', { outputPath: file, maxWidth: DEFAULT_SCREENSHOT_MAX_WIDTH });
      return await fs.readFile(file);
    } finally {
      await fs.rm(file, { force: true }).catch(() => {});
    }
  };

  // Feedback state: last observed JPEG hash and the most recent desktop action status.
  const feedbackState = { hash: null, at: 0, frameBytes: 0, action: null };
  const hashFrame = frame => createHash('sha1').update(frame).digest('hex');
  const grabJpeg = async (quality = 60, maxWidth = DEFAULT_SCREENSHOT_MAX_WIDTH) => {
    if (!captureJpeg) throw new Error('Screen feedback capture is not available. Check Bridge startup logs.');
    return await captureJpeg({ quality, maxWidth });
  };
  const imageResult = (payload, frame, includeImage) => ({
    content: [
      { type: 'text', text: JSON.stringify(payload, null, 2) },
      ...(includeImage && frame ? [{ type: 'image', data: frame.toString('base64'), mimeType: 'image/jpeg' }] : [])
    ]
  });
  const feedbackParam = { feedback: z.boolean().default(false) };
  // Phase 4: normalize one window entry from any GetWindows shape
  // (worker object {handle,processId,...,left,top,width,height,state}, 9-element array, or legacy 3-element array).
  const normalizeWindowEntry = w => {
    if (Array.isArray(w)) {
      if (w.length >= 9) {
        return { windowHandle: String(w[0]), processId: Number(w[1]), processName: String(w[2]), title: String(w[3]), bounds: { left: Number(w[4]), top: Number(w[5]), width: Number(w[6]), height: Number(w[7]) }, state: String(w[8]) };
      }
      if (w.length >= 3) return { processId: Number(w[0]), processName: String(w[1]), title: String(w[2]) };
      return null;
    }
    if (w && typeof w === 'object') {
      const base = { processId: Number(w.processId), processName: String(w.processName ?? ''), title: String(w.title ?? '') };
      const handle = w.windowHandle ?? w.handle;
      const hasBounds = ['left', 'top', 'width', 'height'].some(k => w[k] !== undefined);
      if (handle === undefined && !hasBounds && !w.bounds && w.state === undefined) return base;
      return {
        ...base,
        ...(handle !== undefined ? { windowHandle: String(handle) } : {}),
        ...(hasBounds ? { bounds: { left: Number(w.left), top: Number(w.top), width: Number(w.width), height: Number(w.height) } } : (w.bounds ? { bounds: w.bounds } : {})),
        ...(w.state !== undefined ? { state: String(w.state) } : {})
      };
    }
    return null;
  };
  const normalizeWindows = raw => (Array.isArray(raw) ? raw.map(normalizeWindowEntry).filter(Boolean) : []);
  server.registerTool('computer_get_windows', {
    description: 'List visible top-level Windows applications with process IDs, window titles, bounds and state (normal/minimized/maximized). Phase 4: returns enriched window info when available.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => {
    try {
      requireSession();
      const raw = JSON.parse(await desktopAction('GetWindows'));
      return textResult(normalizeWindows(raw));
    }
    catch (error) { return errorResult(error); }
  });

  // Phase 4: get enriched info about one specific window/process.
  server.registerTool('computer_window_info', {
    description: 'Get detailed window info for a specific process ID: handle, title, bounds, state (normal/minimized/maximized), foreground status and application identity.',
    inputSchema: z.object({ processId: z.number().int().positive() }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ processId }) => {
    try {
      requireSession();
      const raw = JSON.parse(await desktopAction('GetWindows'));
      const fgRaw = await desktopAction('GetForegroundWindow').catch(() => 'null');
      const fg = JSON.parse(fgRaw);
      const matched = normalizeWindows(raw).find(w => w.processId === processId) || null;
      if (!matched) return textResult({ found: false, processId });
      const isForeground = fg && Number(fg.processId) === processId;
      return textResult({ found: true, ...matched, foreground: isForeground, foregroundPid: fg ? Number(fg.processId) : null });
    } catch (error) { return errorResult(error); }
  });

  // Phase 1: unified context snapshot (frame availability + UIA + foreground + geometry).
  // Optionally locate a UIA element and/or validate a target point before acting.
  server.registerTool('computer_context', {
    description: 'Capture a unified context snapshot: screen frame, UIA tree, foreground window, desktop geometry and warnings. Optionally locate a UIA element by selector, or validate a target point against screen bounds, covering UIA elements and expected foreground window before clicking.',
    inputSchema: z.object({
      includeFrame: z.boolean().default(false),
      selector: z.object({ automationId: z.string().optional(), name: z.string().optional(), controlType: z.string().optional() }).optional(),
      target: z.object({ x: z.number(), y: z.number(), expectedWindowHandle: z.string().optional() }).optional()
    }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ includeFrame, selector, target }) => {
    try {
      requireSession();
      let capturedFrame = null;
      const snapshot = await captureContext({
        captureFrame: includeFrame ? async () => { capturedFrame = await grabJpeg(); return capturedFrame; } : async () => null,
        desktopAction
      });
      const payload = { ...snapshot };
      if (selector) payload.elementMatch = findElement(snapshot, selector);
      if (target) payload.targetCheck = verifyTargetBeforeAction(snapshot, { x: target.x, y: target.y }, target.expectedWindowHandle ?? null);
      if (includeFrame && capturedFrame) return imageResult(payload, capturedFrame, true);
      return textResult(payload);
    } catch (error) { return errorResult(error); }
  });

  // Phase 4: focus a window and verify by pid match (not just title).
  server.registerTool('computer_focus_verify', {
    description: 'Focus a window by process ID and verify the result by confirming the foreground process ID matches — not just the window title. Safer than trusting a title match alone.',
    inputSchema: z.object({ processId: z.number().int().positive(), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ processId, feedback }) => {
    try {
      requireSession();
      const token = captureControlToken();
      controlApi.ensureAiAllowed(token);
      const result = JSON.parse(await desktopAction('FocusWindow', { processId }, token.generation));
      // Verify by pid match.
      let verifiedPid = null;
      let pidMatch = false;
      try {
        const fg = JSON.parse(await desktopAction('GetForegroundWindow'));
        verifiedPid = Number(fg?.processId);
        pidMatch = verifiedPid === processId;
      } catch { }
      const outcome = pidMatch ? ACTION_OUTCOMES.SUCCESS_VERIFIED : ACTION_OUTCOMES.SUCCESS_UNVERIFIED;
      const payload = { status: 'success', action: 'computer_focus_verify', ok: true, processId, focusResult: result, verification: { outcome, pidMatch, verifiedPid } };
      if (feedback) {
        const after = await grabJpeg().catch(() => null);
        if (after) return imageResult({ ...payload, frameBytes: after.length }, after, true);
      }
      return textResult(payload);
    } catch (error) { return errorResult(error); }
  });

  // Phase 4: restore a minimized window.
  server.registerTool('computer_restore_window', {
    description: 'Restore a minimized or maximized window to its normal state by process ID, then verify the focus result.',
    inputSchema: z.object({ processId: z.number().int().positive(), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ processId, feedback }) => {
    try {
      requireSession();
      const token = captureControlToken();
      controlApi.ensureAiAllowed(token);
      // Resolve the window handle by process ID; the worker RestoreWindow needs windowHandle.
      const raw = JSON.parse(await desktopAction('GetWindows'));
      const win = normalizeWindows(raw).find(w => w.processId === processId);
      if (!win || !win.windowHandle) return textResult({ status: 'failed', action: 'computer_restore_window', ok: false, processId, outcome: ACTION_OUTCOMES.FAILED, error: `Window not found for process ${processId}.` });
      const result = JSON.parse(await desktopAction('RestoreWindow', { windowHandle: win.windowHandle, processId, title: win.title }, token.generation));
      let verifiedPid = null;
      let pidMatch = false;
      try {
        const fg = JSON.parse(await desktopAction('GetForegroundWindow'));
        verifiedPid = Number(fg?.processId);
        pidMatch = verifiedPid === processId;
      } catch { }
      const outcome = pidMatch ? ACTION_OUTCOMES.SUCCESS_VERIFIED : ACTION_OUTCOMES.SUCCESS_UNVERIFIED;
      const payload = { status: 'success', action: 'computer_restore_window', ok: true, processId, restoreResult: result, verification: { outcome, pidMatch, verifiedPid } };
      if (feedback) {
        const after = await grabJpeg().catch(() => null);
        if (after) return imageResult({ ...payload, frameBytes: after.length }, after, true);
      }
      return textResult(payload);
    } catch (error) { return errorResult(error); }
  });

  const resetFeedback = () => { feedbackState.hash = null; feedbackState.at = 0; feedbackState.frameBytes = 0; feedbackState.action = null; };

  // Runs an interactive desktop action. With feedback=true it also captures the screen before and after
  // the action and reports whether the pixels changed, so the client does not need a separate screenshot.
  const runDesktopAction = async (label, actionName, options, feedback, format = value => value, execute = null) => {
    const startedAt = Date.now();
    const record = { action: label, status: 'working', startedAt: new Date(startedAt).toISOString() };
    let actionAttempted = false;
    let actionCompleted = false;
    feedbackState.action = record;
    try {
      requireSession();
      const observation = isObservationAction(actionName);
      const token = observation ? null : captureControlToken();
      if (!observation) controlApi.ensureAiAllowed(token);
      if (!feedback) {
        const output = await (execute || desktopAction)(actionName, options, token?.generation);
        record.status = 'success';
        record.durationMs = Date.now() - startedAt;
        const formatted = format(output);
        const asText = typeof formatted === 'string' || formatted instanceof String ? String(formatted) : null;
        return textResult(asText !== null && output && output.source ? asText + ' [source: ' + output.source + ']' : formatted);
      }
      const before = await grabJpeg();
      const beforeHash = hashFrame(before);
      // Phase 3: capture foreground window and UIA snapshot before the action.
      let beforeFg = null; let beforeUia = [];
      try { beforeFg = JSON.parse(await desktopAction('GetForegroundWindow')); } catch { }
      try { beforeUia = extractUiaElements(await desktopAction('AccessibilityTree')); } catch { }
      if (!observation) controlApi.ensureAiAllowed(token);
      const actionStarted = Date.now();
      actionAttempted = true;
      const output = await (execute || desktopAction)(actionName, options, token?.generation);
      actionCompleted = true;
      const actionMs = Date.now() - actionStarted;
      // Give the UI a short moment to repaint before comparing frames.
      await new Promise(resolve => setTimeout(resolve, 120));
      const after = await grabJpeg();
      const hash = hashFrame(after);
      feedbackState.hash = hash;
      feedbackState.at = Date.now();
      feedbackState.frameBytes = after.length;
      record.status = 'success';
      record.changed = hash !== beforeHash;
      record.durationMs = Date.now() - startedAt;
      // Phase 3: capture after UIA + foreground, diff, classify outcome.
      let afterFg = null; let afterUia = []; let uiaDiff = null; let windowDiff = { same: true, before: beforeFg, after: null };
      try { afterFg = JSON.parse(await desktopAction('GetForegroundWindow')); } catch { }
      try { afterUia = extractUiaElements(await desktopAction('AccessibilityTree')); } catch { }
      uiaDiff = diffUiaSnapshots(beforeUia, afterUia);
      windowDiff = { same: beforeFg?.processId === afterFg?.processId, before: beforeFg, after: afterFg };
      const outcome = classifyOutcome({ frameChanged: record.changed, uiaDiff, windowDiff, actionError: null, timedOut: false, cancelled: false });
      return imageResult({ status: 'success', action: label, ok: true, changed: record.changed, verification: { status: record.changed ? 'visual_change_detected' : 'no_visual_change', method: 'frame_hash_plus_uia', semantic: uiaDiff?.changed ?? false, outcome, uiaDiff, windowChanged: !windowDiff.same }, beforeHash, hash, actionMs, durationMs: record.durationMs, frameBytes: after.length, output: format(output), source: output && output.source, bloodError: output && output.bloodError }, after, true);
    } catch (error) {
      const timedOut = /timed out/i.test(String(error?.message || error));
      record.status = isControlCancellation(error) ? 'cancelled' : actionCompleted ? 'verification_failed' : timedOut ? 'timeout' : 'failed';
      record.durationMs = Date.now() - startedAt;
      if (feedback) return { isError: true, content: [{ type: 'text', text: JSON.stringify({ status: record.status, action: label, ok: actionCompleted ? true : null, outcome: actionCompleted ? 'executed_unverified' : actionAttempted ? 'unknown' : 'not_executed', error: String(error?.message || error), durationMs: record.durationMs }, null, 2) }] };
      return errorResult(error);
    }
  };
  // Blood engine status (ready, starting, unavailable, auth_failed, stopped).
  let bloodStatus = 'starting';
  const updateBloodStatus = (st) => { bloodStatus = st; };
  const getBloodStatus = () => bloodStatus;

  // Returns an executor for one action. Blood is preferred; auth failures fail closed, other failures fall back to legacy.
  // shortcut: pointer actions stay on the legacy worker until supervised Blood validation passes; move Click/Move/Scroll to Blood after that.
  const runInteractive = (actionName, options) => async (name, opts, expectedGeneration = null) => {
    const token = expectedGeneration && typeof expectedGeneration === 'object' ? expectedGeneration : expectedGeneration === null || expectedGeneration === undefined ? null : { generation: expectedGeneration };
    const legacyFallback = async bloodError => {
      controlApi.ensureAiAllowed(token ?? undefined);
      const output = await desktopAction(name, opts, token?.generation);
      return Object.assign(new String(output), { source: 'legacy', bloodError });
    };
    const failClosedError = (reason) => {
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ status: 'blood_failed', reason, policy: 'fail_closed', action: name }) }] };
    };
    if (!bloodApi) {
      updateBloodStatus('unavailable');
      return legacyFallback('Blood API unavailable');
    }
    let blood;
    try { blood = await (typeof bloodApi === 'function' ? bloodApi() : bloodApi); }
    catch (error) {
      updateBloodStatus('unavailable');
      return legacyFallback(String(error?.message || error));
    }
    if (!blood?.enabled || !blood.run) {
      const isAuth = /auth/i.test(String(blood?.error || ''));
      updateBloodStatus(isAuth ? 'auth_failed' : 'unavailable');
      if (isAuth) return failClosedError(String(blood?.error || 'Blood worker unavailable'));
      return legacyFallback(String(blood?.error || 'Blood worker unavailable'));
    }
    updateBloodStatus('ready');
    try {
      const guard = token ? () => controlApi.ensureAiAllowed(token) : null;
      return await blood.run(name, opts, guard);
    } catch (error) {
      if (isControlCancellation(error)) throw error;
      if (/auth/i.test(String(error?.message || ''))) {
        updateBloodStatus('auth_failed');
        return failClosedError(String(error?.message || error));
      }
      updateBloodStatus('unavailable');
      return legacyFallback(String(error?.message || error));
    }
  };

  server.registerTool('computer_blood_status', {
    description: 'Show Blood engine status: ready, starting, unavailable, auth_failed, or stopped.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => {
    if (!bloodApi) {
      updateBloodStatus('unavailable');
      return { content: [{ type: 'text', text: JSON.stringify({ status: 'unavailable', worker: 'not configured' }) }] };
    }
    let blood;
    try { blood = await (typeof bloodApi === 'function' ? bloodApi() : bloodApi); }
    catch (error) { blood = { enabled: false, error: String(error?.message || error) }; }
    if (!blood?.enabled || !blood.run) {
      const detail = String(blood?.error || 'Blood worker unavailable');
      const isAuth = /auth/i.test(detail);
      updateBloodStatus(isAuth ? 'auth_failed' : 'unavailable');
      return { content: [{ type: 'text', text: JSON.stringify({ status: getBloodStatus(), worker: detail }) }] };
    }
    // Report the live worker state, not only the last action result.
    let worker = 'running';
    let live = true;
    try { if (blood.ping) await blood.ping(); }
    catch (error) { live = false; worker = String(error?.message || error); }
    const status = live ? 'ready' : 'unavailable';
    updateBloodStatus(status);
    return { content: [{ type: 'text', text: JSON.stringify({ status, worker }) }] };
  });

  server.registerTool('computer_start', {
    description: 'Start an explicit Computer Use session. Required before calling computer control tools. Captures the currently foreground application window so it can be restored when the session ends.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => {
    try { controlApi.ensureAiAllowed(); } catch (error) { return errorResult(error); }
    if (session?.active) return textResult({ active: true, sessionId: session.id, startedAt: session.startedAt, alreadyActive: true });
    resetFeedback();
    originWindow = null;
    try {
      const foreground = JSON.parse(await desktopAction('GetForegroundWindow'));
      if (foreground?.windowHandle && Number(foreground.processId) > 0) originWindow = foreground;
    } catch { /* A missing origin must not prevent computer control from starting. */ }
    let browserWindow = { detected: false, maximized: false, skipped: 'foreground_window_not_a_supported_browser' };
    if (originWindow && /^(msedge|chrome)$/i.test(String(originWindow.processName || ''))) {
      browserWindow = { detected: true, maximized: false };
      try {
        const result = JSON.parse(await desktopAction('MaximizeWindow', originWindow));
        browserWindow = { detected: true, maximized: result.maximized === true, processId: result.processId, title: result.title };
      } catch (error) {
        browserWindow = { detected: true, maximized: false, error: String(error?.message || error) };
      }
    }
    session = { id: String(++sessionSequence), active: true, startedAt: new Date().toISOString() };
    controlApi.setSessionActive(true);
    // Do not start screen perception with the session. Capture only on explicit visual requests.
    const perception = { active: false, mode: 'on-demand', reason: 'idle_until_visual_request' };
    return textResult({ active: true, sessionId: session.id, startedAt: session.startedAt, owner: controlApi.status().owner, returnToOrigin: Boolean(originWindow), browserWindow, visualPerception: perception });
  });

  server.registerTool('computer_stop', {
    description: 'Stop the active Computer Use session when the task is finished. Further computer actions are rejected until computer_start is called again. Automatically restores the exact application window that was foreground at computer_start, unless the user currently owns desktop control.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => {
    if (!session?.active) return textResult({ active: false, stopped: false });
    const stoppedId = session.id;
    const returnTarget = originWindow;
    originWindow = null;
    session = { ...session, active: false, stoppedAt: new Date().toISOString() };
    await stream().stop();
    resetFeedback();
    let overlayCleared = false;
    if (controlApi.status().owner !== 'USER') {
      try { await desktopAction('OverlayClear'); overlayCleared = true; } catch { }
    }
    controlApi.setSessionActive(false);
    let returnStatus = { attempted: false, restored: false };
    if (returnTarget && controlApi.status().owner !== 'USER') {
      returnStatus = { attempted: true, restored: false };
      try {
        const restored = JSON.parse(await desktopAction('RestoreWindow', returnTarget));
        returnStatus = { attempted: true, restored: restored.focused === true, processId: restored.processId, title: restored.title };
      } catch (error) {
        returnStatus = { attempted: true, restored: false, error: String(error?.message || error) };
      }
    } else if (returnTarget) {
      returnStatus = { attempted: false, restored: false, skipped: 'user_owns_desktop' };
    }
    return textResult({ active: false, stopped: true, sessionId: stoppedId, stoppedAt: session.stoppedAt, owner: controlApi.status().owner, overlayCleared, returnToOrigin: returnStatus });
  });

  server.registerTool('computer_status', {
    description: 'Get Computer Use session state and persistent desktop worker availability.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => textResult({ enabled: true, active: Boolean(session?.active), ...(session || {}) }));

  server.registerTool('computer_screenshot', {
    description: 'Capture a scaled PNG preview of the virtual desktop (maximum width 1648px). Returned metadata defines screenshot-coordinate space; use coordinateSpace=screenshot for mouse tools.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => {
    try { requireSession(); const screen = JSON.parse(await desktopAction('ScreenInfo')); const geometry = getScreenshotGeometry(screen); const data = await capture(); return { content: [{ type: 'image', data: data.toString('base64'), mimeType: 'image/png' }, { type: 'text', text: JSON.stringify({ coordinateSpace: 'screenshot', imageWidth: geometry.imageWidth, imageHeight: geometry.imageHeight, screenBounds: screen }) }] }; }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_screen_info', {
    description: 'Get virtual desktop bounds, dimensions and monitor count.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => {
    try { requireSession(); return textResult(JSON.parse(await desktopAction('ScreenInfo'))); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_accessibility_tree', {
    description: 'Read the Windows UI Automation control tree for the desktop or one process. Returns names, control types, AutomationIds and physical bounds; never reads Edit/ValuePattern contents.',
    inputSchema: z.object({ processId: z.number().int().positive().optional(), maxNodes: z.number().int().min(1).max(500).default(200), maxDepth: z.number().int().min(0).max(8).default(4) }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ processId, maxNodes, maxDepth }) => runDesktopAction('computer_accessibility_tree', 'AccessibilityTree', { processId, maxNodes, maxDepth }, false, value => JSON.parse(value)));

  server.registerTool('computer_focus', {
    description: 'Bring a visible Windows application window to the foreground by its process ID. Use computer_get_windows to discover process IDs. Set feedback=true to also report whether the screen changed.',
    inputSchema: z.object({ processId: z.number().int().positive(), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ processId, feedback }) => runDesktopAction('computer_focus', 'FocusWindow', { processId }, feedback, value => JSON.parse(value)));

  // Keep pointer input on the verified desktop worker path. Blood can acknowledge mouse dispatch
  // without reliably applying the normalized physical coordinates; keyboard/text remain Blood-routed.
  server.registerTool('computer_click', {
    description: 'Click a coordinate. Defaults to screenshot coordinates from computer_screenshot (maximum width 1648px); set coordinateSpace=physical for legacy physical pixels.',
    inputSchema: z.object({ x: z.number().int(), y: z.number().int(), coordinateSpace: z.enum(['screenshot', 'physical']).default('screenshot'), button: z.enum(['left', 'right', 'middle']).default('left'), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ x, y, coordinateSpace, button, feedback }) => { const point = coordinateSpace === 'screenshot' ? screenshotToPhysicalPoint(x, y, JSON.parse(await desktopAction('ScreenInfo'))) : { x, y }; const execute = (name, opts, generation) => desktopAction(name, opts, generation); return runDesktopAction('computer_click', 'Click', { ...point, button }, feedback, v => v, execute); });

  server.registerTool('computer_move', {
    description: 'Move the pointer to a coordinate. Defaults to screenshot coordinates from computer_screenshot; set coordinateSpace=physical for physical pixels.',
    inputSchema: z.object({ x: z.number().int(), y: z.number().int(), coordinateSpace: z.enum(['screenshot', 'physical']).default('screenshot'), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ x, y, coordinateSpace, feedback }) => { const point = coordinateSpace === 'screenshot' ? screenshotToPhysicalPoint(x, y, JSON.parse(await desktopAction('ScreenInfo'))) : { x, y }; const execute = (name, opts, generation) => desktopAction(name, opts, generation); return runDesktopAction('computer_move', 'Move', point, feedback, v => v, execute); });

  server.registerTool('computer_scroll', {
    description: 'Scroll at a coordinate. Defaults to screenshot coordinates from computer_screenshot; set coordinateSpace=physical for physical pixels. Positive delta scrolls up.',
    inputSchema: z.object({ x: z.number().int(), y: z.number().int(), coordinateSpace: z.enum(['screenshot', 'physical']).default('screenshot'), delta: z.number().int().min(-20).max(20), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ x, y, coordinateSpace, delta, feedback }) => { const point = coordinateSpace === 'screenshot' ? screenshotToPhysicalPoint(x, y, JSON.parse(await desktopAction('ScreenInfo'))) : { x, y }; const execute = (name, opts, generation) => desktopAction(name, opts, generation); return runDesktopAction('computer_scroll', 'Scroll', { ...point, delta }, feedback, v => v, execute); });

  server.registerTool('computer_type', {
    description: 'Paste text into the currently focused Windows control using the clipboard. Set feedback=true to also report whether the screen changed.',
    inputSchema: z.object({ text: z.string().max(10000), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ text, feedback }) => { const execute = runInteractive('TypeText', { text }); return runDesktopAction('computer_type', 'TypeText', { text }, feedback, v => v, execute); });

  server.registerTool('computer_keypress', {
    description: 'Send a Windows SendKeys sequence to the focused application, e.g. {ENTER}, ^l, or %({TAB}). Set feedback=true to also report whether the screen changed.',
    inputSchema: z.object({ keys: z.string().min(1).max(100), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ keys, feedback }) => { const execute = runInteractive('KeyPress', { key: keys }); return runDesktopAction('computer_keypress', 'KeyPress', { key: keys }, feedback, v => v, execute); });

  server.registerTool('computer_drag', {
    description: 'Drag between coordinates. Defaults to screenshot coordinates from computer_screenshot; set coordinateSpace=physical for physical pixels.',
    inputSchema: z.object({ fromX: z.number().int(), fromY: z.number().int(), toX: z.number().int(), toY: z.number().int(), coordinateSpace: z.enum(['screenshot', 'physical']).default('screenshot'), button: z.enum(['left', 'right', 'middle']).default('left'), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ fromX, fromY, toX, toY, coordinateSpace, button, feedback }) => { const screen = coordinateSpace === 'screenshot' ? JSON.parse(await desktopAction('ScreenInfo')) : null; const from = screen ? screenshotToPhysicalPoint(fromX, fromY, screen) : { x: fromX, y: fromY }; const to = screen ? screenshotToPhysicalPoint(toX, toY, screen) : { x: toX, y: toY }; return runDesktopAction('computer_drag', 'Drag', { fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, button }, feedback); });

  server.registerTool('computer_sequence', {
    description: 'Execute up to 20 ordered desktop actions in one MCP call. Click and scroll coordinates default to screenshot space from computer_screenshot; set coordinateSpace=physical to use Windows pixels. User-control guard is checked before every action. feedback=true captures before/after frames.',
    inputSchema: z.object({
      coordinateSpace: z.enum(['screenshot', 'physical']).default('screenshot'),
      actions: z.array(z.discriminatedUnion('action', [
        z.object({ action: z.literal('focus'), processId: z.number().int().positive() }),
        z.object({ action: z.literal('keypress'), keys: z.string().min(1).max(100) }),
        z.object({ action: z.literal('type'), text: z.string().max(10000) }),
        z.object({ action: z.literal('click'), x: z.number().int(), y: z.number().int(), button: z.enum(['left', 'right', 'middle']).default('left') }),
        z.object({ action: z.literal('scroll'), x: z.number().int(), y: z.number().int(), delta: z.number().int().min(-20).max(20) }),
        z.object({ action: z.literal('wait'), ms: z.number().int().min(0).max(15000) })
      ])).min(1).max(20),
      feedback: z.boolean().default(true)
    }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ actions, coordinateSpace, feedback }) => {
    const startedAt = Date.now();
    const completed = [];
    let actionAttempted = false;
    try {
      requireSession();
      const token = captureControlToken();
      controlApi.ensureAiAllowed(token);
      const before = feedback ? await grabJpeg() : null;
      controlApi.ensureAiAllowed(token);
      const coordinateScreen = coordinateSpace === 'screenshot' && actions.some(item => item.action === 'click' || item.action === 'scroll')
        ? JSON.parse(await desktopAction('ScreenInfo')) : null;
      for (let index = 0; index < actions.length; index++) {
        controlApi.ensureAiAllowed(token);
        const item = actions[index];
        actionAttempted = true;
        let output;
        if (item.action === 'focus') {
          output = await desktopAction('FocusWindow', { processId: item.processId }, token.generation);
          let focus;
          try { focus = JSON.parse(output); } catch { throw new Error('Focus action returned invalid status.'); }
          if (focus.focused !== true || focus.maximized !== true || Number(focus.processId) !== item.processId) throw new Error('Target window did not confirm foreground focus and maximized state.');
        } else if (item.action === 'keypress') {
          output = await desktopAction('KeyPress', { key: item.keys }, token.generation);
        } else if (item.action === 'type') {
          output = await desktopAction('TypeText', { text: item.text }, token.generation);
        } else if (item.action === 'click') {
          const point = coordinateScreen ? screenshotToPhysicalPoint(item.x, item.y, coordinateScreen) : { x: item.x, y: item.y };
          output = await desktopAction('Click', { ...point, button: item.button }, token.generation);
        } else if (item.action === 'scroll') {
          const point = coordinateScreen ? screenshotToPhysicalPoint(item.x, item.y, coordinateScreen) : { x: item.x, y: item.y };
          output = await desktopAction('Scroll', { ...point, delta: item.delta }, token.generation);
        } else if (item.action === 'wait') {
          await new Promise(resolve => setTimeout(resolve, item.ms));
          output = 'WAIT_COMPLETED';
        }
        completed.push({ index, action: item.action, output: typeof output === 'string' ? output : String(output ?? '') });
      }
      const durationMs = Date.now() - startedAt;
      if (!feedback) return textResult({ status: 'success', completed: completed.length, actions: completed, durationMs });
      await new Promise(resolve => setTimeout(resolve, 150));
      const after = await grabJpeg();
      const beforeHash = hashFrame(before);
      const hash = hashFrame(after);
      feedbackState.hash = hash;
      feedbackState.at = Date.now();
      feedbackState.frameBytes = after.length;
      feedbackState.action = { action: 'computer_sequence', status: 'success', startedAt: new Date(startedAt).toISOString(), durationMs, completed: completed.length };
      return imageResult({ status: 'success', action: 'computer_sequence', ok: true, completed: completed.length, actions: completed, changed: hash !== beforeHash, verification: { status: hash !== beforeHash ? 'visual_change_detected' : 'no_visual_change', method: 'frame_hash', semantic: false }, beforeHash, hash, durationMs, frameBytes: after.length }, after, true);
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      const message = String(error?.message || error);
      const status = isControlCancellation(error) ? 'cancelled' : /timed out/i.test(message) ? 'timeout' : 'failed';
      feedbackState.action = { action: 'computer_sequence', status, startedAt: new Date(startedAt).toISOString(), durationMs, completed: completed.length };
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ status, action: 'computer_sequence', ok: completed.length > 0 ? null : false, outcome: actionAttempted ? 'partial' : 'not_executed', completed: completed.length, actions: completed, error: message, durationMs }, null, 2) }] };
    }
  });

  server.registerTool('computer_monitor', {
    description: 'Capture one or more sequential desktop frames for visual monitoring. Returns PNG images; this is a bounded snapshot operation, not a background stream.',
    inputSchema: z.object({ frames: z.number().int().min(1).max(12).default(3), intervalMs: z.number().int().min(66).max(2000).default(125) }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ frames, intervalMs }) => {
    try {
      requireSession();
      const screen = JSON.parse(await desktopAction('ScreenInfo'));
      const geometry = getScreenshotGeometry(screen);
      const startedAt = Date.now();
      const content = [];
      const capturedAt = [];
      for (let index = 0; index < frames; index++) {
        const data = await capture();
        capturedAt.push(new Date().toISOString());
        content.push({ type: 'image', data: data.toString('base64'), mimeType: 'image/png' });
        if (index + 1 < frames) await new Promise(resolve => setTimeout(resolve, intervalMs));
      }
      content.push({ type: 'text', text: JSON.stringify({ coordinateSpace: 'screenshot', imageWidth: geometry.imageWidth, imageHeight: geometry.imageHeight, screenBounds: screen, framesCaptured: capturedAt.length, capturedAt, intervalMs, elapsedMs: Date.now() - startedAt }) });
      return { content };
    } catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_observe', {
    description: 'Capture a compact JPEG frame and report whether the screen changed since the previous observation (computer_observe, computer_wait_change, or an action with feedback=true). Use this instead of repeated screenshots when checking visual state.',
    inputSchema: z.object({ quality: z.number().int().min(20).max(100).default(60), maxWidth: z.number().int().min(320).max(3840).default(DEFAULT_SCREENSHOT_MAX_WIDTH), includeImage: z.boolean().default(true) }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ quality, maxWidth, includeImage }) => {
    const startedAt = Date.now();
    try {
      requireSession();
      const frame = await grabJpeg(quality, maxWidth);
      const hash = hashFrame(frame);
      const previousHash = feedbackState.hash;
      feedbackState.hash = hash;
      feedbackState.at = Date.now();
      feedbackState.frameBytes = frame.length;
      return imageResult({ status: 'success', changed: previousHash ? previousHash !== hash : null, hash, previousHash, capturedAt: new Date().toISOString(), elapsedMs: Date.now() - startedAt, frameBytes: frame.length, quality, maxWidth }, frame, includeImage);
    } catch (error) {
      const timedOut = /timed out/i.test(String(error?.message || error));
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ status: timedOut ? 'timeout' : 'failed', ok: false, error: String(error?.message || error), elapsedMs: Date.now() - startedAt }, null, 2) }] };
    }
  });

  server.registerTool('computer_wait_change', {
    description: 'Wait until the screen changes from the last observed frame hash, or until timeoutMs expires. The baseline is the latest computer_observe / computer_wait_change / feedback=true action hash, or a fresh capture when none exists. Returns status success with changed=true and the new frame, status timeout when nothing changed, or status failed.',
    inputSchema: z.object({ timeoutMs: z.number().int().min(100).max(15000).default(2000), quality: z.number().int().min(20).max(100).default(60), maxWidth: z.number().int().min(320).max(3840).default(DEFAULT_SCREENSHOT_MAX_WIDTH), includeImage: z.boolean().default(true) }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ timeoutMs, quality, maxWidth, includeImage }) => {
    const startedAt = Date.now();
    try {
      requireSession();
      const initialFrame = stream().latest();
      let baselineHash = initialFrame ? hashFrame(initialFrame.frame) : feedbackState.hash;
      if (!baselineHash) baselineHash = hashFrame(await grabJpeg(quality, maxWidth));
      feedbackState.hash = baselineHash;
      feedbackState.at = Date.now();
      const pollMs = 60;
      while (Date.now() - startedAt < timeoutMs) {
        const remaining = timeoutMs - (Date.now() - startedAt);
        await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, Math.max(0, remaining))));
        const cached = stream().latest();
        const frame = cached && cached.ageMs <= 500 ? cached.frame : await grabJpeg(quality, maxWidth);
        const hash = hashFrame(frame);
        if (hash !== baselineHash) {
          feedbackState.hash = hash;
          feedbackState.at = Date.now();
          feedbackState.frameBytes = frame.length;
          return imageResult({ status: 'success', changed: true, baselineHash, hash, elapsedMs: Date.now() - startedAt, frameBytes: frame.length, quality, maxWidth }, frame, includeImage);
        }
      }
      return imageResult({ status: 'timeout', changed: false, baselineHash, hash: baselineHash, elapsedMs: Date.now() - startedAt, timeoutMs }, null, false);
    } catch (error) {
      const timedOut = /timed out/i.test(String(error?.message || error));
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ status: timedOut ? 'timeout' : 'failed', changed: null, ok: false, error: String(error?.message || error), elapsedMs: Date.now() - startedAt }, null, 2) }] };
    }
  });

  server.registerTool('computer_feedback_status', {
    description: 'Report the last observed frame hash and the status (working, success, failed, timeout) of the most recent desktop action.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => textResult({
    sessionActive: Boolean(session?.active),
    lastAction: feedbackState.action,
    observation: { hash: feedbackState.hash, at: feedbackState.at ? new Date(feedbackState.at).toISOString() : null, frameBytes: feedbackState.frameBytes }
  }));

  server.registerTool('computer_watch', {
    description: 'Receive a short burst of live visual frames from the persistent background screen stream in one MCP response. This is a bounded observation window (not an unbounded push subscription). No screenshot polling or stream window is required. Observation continues while the USER owns interactive control; unchanged frames are omitted.',
    inputSchema: z.object({
      durationMs: z.number().int().min(250).max(10000).default(2000),
      intervalMs: z.number().int().min(66).max(1000).default(200),
      maxFrames: z.number().int().min(1).max(12).default(6),
      includeUnchanged: z.boolean().default(false)
    }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ durationMs, intervalMs, maxFrames, includeUnchanged }) => {
    const startedAt = Date.now();
    const content = [];
    const frames = [];
    let samplesObserved = 0;
    let previousHash = null;
    let lastCapturedAt = null;
    let status = 'success';
    let error = null;
    try {
      requireSession();
      ensureOnDemandPerception();
      const deadline = startedAt + durationMs;
      while (Date.now() < deadline && frames.length < maxFrames) {
        requireSession();
        let latest = stream().latest();
        if (!latest || latest.ageMs > Math.max(500, intervalMs * 2)) latest = await stream().refresh();
        if (latest?.frame && Buffer.isBuffer(latest.frame)) {
          samplesObserved++;
          const hash = hashFrame(latest.frame);
          const capturedAt = latest.capturedAt || new Date().toISOString();
          const isNewCapture = capturedAt !== lastCapturedAt;
          const changed = previousHash === null ? true : hash !== previousHash;
          if (isNewCapture && (includeUnchanged || changed || previousHash === null)) {
            frames.push({ index: frames.length, capturedAt, ageMs: latest.ageMs ?? null, changed, frameBytes: latest.frame.length });
            content.push({ type: 'image', data: latest.frame.toString('base64'), mimeType: 'image/jpeg' });
          }
          if (isNewCapture) {
            previousHash = hash;
            lastCapturedAt = capturedAt;
          }
        }
        if (frames.length >= maxFrames || Date.now() >= deadline) break;
        await new Promise(resolve => setTimeout(resolve, Math.min(intervalMs, Math.max(1, deadline - Date.now()))));
      }
      if (!frames.length) status = samplesObserved ? 'no_changes' : 'no_frames';
    } catch (cause) {
      error = String(cause?.message || cause);
      status = isControlCancellation(cause) || /computer session (?:stopped|is not active)/i.test(error) ? 'cancelled' : 'failed';
    }
    content.unshift({ type: 'text', text: JSON.stringify({
      status,
      source: 'persistent_background_screen_stream',
      bounded: true,
      durationMs: Date.now() - startedAt,
      requestedDurationMs: durationMs,
      intervalMs,
      samplesObserved,
      framesCaptured: frames.length,
      frames,
      ...(error ? { error } : {})
    }, null, 2) });
    return { content, ...(status === 'failed' ? { isError: true } : {}) };
  });

  server.registerTool('computer_latest_frame', {
    description: 'Return the freshest cached background screen frame from the active Computer Use session. No stream window or HTTP polling client is required. Call after actions or whenever fresh visual context is needed.',
    inputSchema: z.object({ maxAgeMs: z.number().int().min(50).max(10000).default(750) }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ maxAgeMs }) => {
    try {
      requireSession();
      ensureOnDemandPerception();
      let latest = stream().latest();
      if (!latest || latest.ageMs > maxAgeMs) latest = await stream().refresh();
      if (!latest) return textResult({ status: 'warming_up', message: 'Background visual perception is starting. Retry shortly.' });
      if (latest.ageMs > maxAgeMs) return textResult({ status: 'stale', capturedAt: latest.capturedAt, ageMs: latest.ageMs, maxAgeMs });
      return imageResult({ status: 'success', capturedAt: latest.capturedAt, ageMs: latest.ageMs, frameBytes: latest.frame.length, source: 'background_latest_frame' }, latest.frame, true);
    } catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_stream_start', {
    description: 'Start the live MJPEG screen stream. In the Legacy Tunnel, the same feed is also relayed through the authenticated HTTP gateway at /vision/stream and /vision/latest for a trusted HTTPS reverse tunnel; identical consecutive frames are not resent.',
    inputSchema: z.object({ fps: z.number().int().min(1).max(15).default(8), quality: z.number().int().min(20).max(100).default(60), maxWidth: z.number().int().min(320).max(3840).default(DEFAULT_SCREENSHOT_MAX_WIDTH) }),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async (options) => {
    try { requireSession(); return textResult({ ...stream().start(options), remoteVision: remoteVisionInfo() }); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_stream_stop', {
    description: 'Stop the live screen stream immediately and close all connected stream clients.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => {
    try { return textResult(stream().stop()); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_stream_status', {
    description: 'Get live screen stream configuration, connected client count, frame counters and endpoint URLs.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => {
    try { return textResult({ sessionActive: Boolean(session?.active), ...stream().snapshot(), remoteVision: remoteVisionInfo() }); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_control_status', {
    description: 'Report the desktop Control Owner (AI, USER, NONE), generation counter, and whether the physical-input guard and take/return hotkeys are active.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => textResult({ ...controlApi.status(), sessionActive: Boolean(session?.active) }));

  server.registerTool('computer_take_control', {
    description: 'Hand the desktop to the user: cancel queued and running AI interactive actions immediately, block AI interactive desktop actions, and set Control Owner to USER. Screen observation and the screen stream continue. Pressing ESC immediately hands control to the user while preserving screen observation.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => textResult({ ...controlApi.takeControl('tool'), sessionActive: Boolean(session?.active) }));

  server.registerTool('computer_return_control', {
    description: 'Return desktop control to the AI after the user agrees. Sets Control Owner to AI when a Computer Use session is active, otherwise NONE. The user can return control through the explicit computer_return_control action.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => textResult({ ...controlApi.returnControl('tool'), sessionActive: Boolean(session?.active) }));

  server.registerTool('computer_emergency_stop', {
    description: 'Emergency stop: take desktop control for the user, cancel queued and running AI actions immediately, stop the screen stream, and end the Computer Use session. Call computer_return_control and computer_start to resume.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => {
    controlApi.emergencyStop();
    if (session?.active) session = { ...session, active: false, stoppedAt: new Date().toISOString() };
    resetFeedback();
    controlApi.setSessionActive(false);
    try { stream().stop(); } catch { }
    // Phase 2 integration: raise the process-wide safety-stop so the task planner also halts.
    try { const { activateSafetyStop } = await import('./tasks.mjs'); activateSafetyStop('emergency_stop'); } catch { }
    return textResult({ stopped: true, ...controlApi.status(), sessionActive: false });
  });

  return { enabled: true };
}
