import path from 'node:path';
import { createHash } from 'node:crypto';
import { DEFAULT_SCREENSHOT_MAX_WIDTH, getScreenshotGeometry, screenshotToPhysicalPoint } from './desktop-coordinates.mjs';

function textResult(value) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}
function errorResult(error) {
  return { isError: true, content: [{ type: 'text', text: String(error?.message || error) }] };
}

export function registerComputerTools({ server, z, desktopAction, fs, os, enabled = true, screenStream = null, captureJpeg = null, control = null }) {
  if (!enabled) return { enabled: false };
  const controlApi = control || {
    status: () => ({ owner: 'NONE', generation: 0, changedAt: null, reason: '', lastUserInputAt: null, sessionActive: false, guardActive: false }),
    takeControl: () => { throw new Error('Control guard is not available.'); },
    returnControl: () => { throw new Error('Control guard is not available.'); },
    emergencyStop: () => { throw new Error('Control guard is not available.'); },
    setSessionActive: () => {},
    ensureAiAllowed: () => {}
  };
  const stream = () => screenStream || {
    start: () => { throw new Error('Screen stream server is not available. Check Bridge startup logs.'); },
    stop: () => ({ available: false, active: false, subscribers: 0 }),
    snapshot: () => ({ available: false, active: false, subscribers: 0 })
  };
  let session = null;
  let sessionSequence = 0;
  const requireSession = () => {
    if (!session?.active) throw new Error('Computer session is not active. Call computer_start first.');
    return session;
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
  const resetFeedback = () => { feedbackState.hash = null; feedbackState.at = 0; feedbackState.frameBytes = 0; feedbackState.action = null; };

  // Runs an interactive desktop action. With feedback=true it also captures the screen before and after
  // the action and reports whether the pixels changed, so the client does not need a separate screenshot.
  const runDesktopAction = async (label, actionName, options, feedback, format = value => value) => {
    const startedAt = Date.now();
    const record = { action: label, status: 'working', startedAt: new Date(startedAt).toISOString() };
    let actionAttempted = false;
    let actionCompleted = false;
    feedbackState.action = record;
    try {
      requireSession();
      controlApi.ensureAiAllowed();
      if (!feedback) {
        const output = await desktopAction(actionName, options);
        record.status = 'success';
        record.durationMs = Date.now() - startedAt;
        return textResult(format(output));
      }
      const before = await grabJpeg();
      const beforeHash = hashFrame(before);
      const actionStarted = Date.now();
      actionAttempted = true;
      const output = await desktopAction(actionName, options);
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
      return imageResult({ status: 'success', action: label, ok: true, changed: record.changed, verification: { status: record.changed ? 'visual_change_detected' : 'no_visual_change', method: 'frame_hash', semantic: false }, beforeHash, hash, actionMs, durationMs: record.durationMs, frameBytes: after.length, output: format(output) }, after, true);
    } catch (error) {
      const timedOut = /timed out/i.test(String(error?.message || error));
      record.status = actionCompleted ? 'verification_failed' : timedOut ? 'timeout' : 'failed';
      record.durationMs = Date.now() - startedAt;
      if (feedback) return { isError: true, content: [{ type: 'text', text: JSON.stringify({ status: record.status, action: label, ok: actionCompleted ? true : null, outcome: actionCompleted ? 'executed_unverified' : actionAttempted ? 'unknown' : 'not_executed', error: String(error?.message || error), durationMs: record.durationMs }, null, 2) }] };
      return errorResult(error);
    }
  };
  const feedbackParam = { feedback: z.boolean().default(false) };

  server.registerTool('computer_start', {
    description: 'Start an explicit Computer Use session. Required before calling computer control tools.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => {
    try { controlApi.ensureAiAllowed(); } catch (error) { return errorResult(error); }
    if (session?.active) return textResult({ active: true, sessionId: session.id, startedAt: session.startedAt, alreadyActive: true });
    resetFeedback();
    session = { id: String(++sessionSequence), active: true, startedAt: new Date().toISOString() };
    controlApi.setSessionActive(true);
    return textResult({ active: true, sessionId: session.id, startedAt: session.startedAt, owner: controlApi.status().owner });
  });

  server.registerTool('computer_stop', {
    description: 'Stop the active Computer Use session. Further computer actions are rejected until computer_start is called again.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => {
    if (!session?.active) return textResult({ active: false, stopped: false });
    const stoppedId = session.id;
    session = { ...session, active: false, stoppedAt: new Date().toISOString() };
    await stream().stop();
    resetFeedback();
    controlApi.setSessionActive(false);
    return textResult({ active: false, stopped: true, sessionId: stoppedId, stoppedAt: session.stoppedAt, owner: controlApi.status().owner });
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
    try { requireSession(); controlApi.ensureAiAllowed(); const screen = JSON.parse(await desktopAction('ScreenInfo')); const geometry = getScreenshotGeometry(screen); const data = await capture(); return { content: [{ type: 'image', data: data.toString('base64'), mimeType: 'image/png' }, { type: 'text', text: JSON.stringify({ coordinateSpace: 'screenshot', imageWidth: geometry.imageWidth, imageHeight: geometry.imageHeight, screenBounds: screen }) }] }; }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_screen_info', {
    description: 'Get virtual desktop bounds, dimensions and monitor count.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => {
    try { requireSession(); controlApi.ensureAiAllowed(); return textResult(JSON.parse(await desktopAction('ScreenInfo'))); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_accessibility_tree', {
    description: 'Read the Windows UI Automation control tree for the desktop or one process. Returns names, control types, AutomationIds and physical bounds; never reads Edit/ValuePattern contents.',
    inputSchema: z.object({ processId: z.number().int().positive().optional(), maxNodes: z.number().int().min(1).max(500).default(200), maxDepth: z.number().int().min(0).max(8).default(4) }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ processId, maxNodes, maxDepth }) => runDesktopAction('computer_accessibility_tree', 'AccessibilityTree', { processId, maxNodes, maxDepth }, false, value => JSON.parse(value)));

  server.registerTool('computer_get_windows', {
    description: 'List visible top-level Windows applications with process IDs and window titles.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => {
    try { requireSession(); return textResult(JSON.parse(await desktopAction('GetWindows'))); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_focus', {
    description: 'Bring a visible Windows application window to the foreground by its process ID. Use computer_get_windows to discover process IDs. Set feedback=true to also report whether the screen changed.',
    inputSchema: z.object({ processId: z.number().int().positive(), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ processId, feedback }) => runDesktopAction('computer_focus', 'FocusWindow', { processId }, feedback, value => JSON.parse(value)));

  server.registerTool('computer_click', {
    description: 'Click a coordinate. Defaults to screenshot coordinates from computer_screenshot (maximum width 1648px); set coordinateSpace=physical for legacy physical pixels.',
    inputSchema: z.object({ x: z.number().int(), y: z.number().int(), coordinateSpace: z.enum(['screenshot', 'physical']).default('screenshot'), button: z.enum(['left', 'right', 'middle']).default('left'), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ x, y, coordinateSpace, button, feedback }) => { const point = coordinateSpace === 'screenshot' ? screenshotToPhysicalPoint(x, y, JSON.parse(await desktopAction('ScreenInfo'))) : { x, y }; return runDesktopAction('computer_click', 'Click', { ...point, button }, feedback); });

  server.registerTool('computer_move', {
    description: 'Move the pointer to a coordinate. Defaults to screenshot coordinates from computer_screenshot; set coordinateSpace=physical for physical pixels.',
    inputSchema: z.object({ x: z.number().int(), y: z.number().int(), coordinateSpace: z.enum(['screenshot', 'physical']).default('screenshot'), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ x, y, coordinateSpace, feedback }) => { const point = coordinateSpace === 'screenshot' ? screenshotToPhysicalPoint(x, y, JSON.parse(await desktopAction('ScreenInfo'))) : { x, y }; return runDesktopAction('computer_move', 'Move', point, feedback); });

  server.registerTool('computer_scroll', {
    description: 'Scroll at a coordinate. Defaults to screenshot coordinates from computer_screenshot; set coordinateSpace=physical for physical pixels. Positive delta scrolls up.',
    inputSchema: z.object({ x: z.number().int(), y: z.number().int(), coordinateSpace: z.enum(['screenshot', 'physical']).default('screenshot'), delta: z.number().int().min(-20).max(20), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ x, y, coordinateSpace, delta, feedback }) => { const point = coordinateSpace === 'screenshot' ? screenshotToPhysicalPoint(x, y, JSON.parse(await desktopAction('ScreenInfo'))) : { x, y }; return runDesktopAction('computer_scroll', 'Scroll', { ...point, delta }, feedback); });

  server.registerTool('computer_type', {
    description: 'Paste text into the currently focused Windows control using the clipboard. Set feedback=true to also report whether the screen changed.',
    inputSchema: z.object({ text: z.string().max(10000), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ text, feedback }) => runDesktopAction('computer_type', 'TypeText', { text }, feedback));

  server.registerTool('computer_keypress', {
    description: 'Send a Windows SendKeys sequence to the focused application, e.g. {ENTER}, ^l, or %({TAB}). Set feedback=true to also report whether the screen changed.',
    inputSchema: z.object({ keys: z.string().min(1).max(100), ...feedbackParam }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ keys, feedback }) => runDesktopAction('computer_keypress', 'KeyPress', { key: keys }, feedback));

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
      controlApi.ensureAiAllowed();
      const before = feedback ? await grabJpeg() : null;
      const coordinateScreen = coordinateSpace === 'screenshot' && actions.some(item => item.action === 'click' || item.action === 'scroll')
        ? JSON.parse(await desktopAction('ScreenInfo')) : null;
      for (let index = 0; index < actions.length; index++) {
        controlApi.ensureAiAllowed();
        const item = actions[index];
        actionAttempted = true;
        let output;
        if (item.action === 'focus') {
          output = await desktopAction('FocusWindow', { processId: item.processId });
          let focus;
          try { focus = JSON.parse(output); } catch { throw new Error('Focus action returned invalid status.'); }
          if (focus.focused !== true || focus.maximized !== true || Number(focus.processId) !== item.processId) throw new Error('Target window did not confirm foreground focus and maximized state.');
        } else if (item.action === 'keypress') {
          output = await desktopAction('KeyPress', { key: item.keys });
        } else if (item.action === 'type') {
          output = await desktopAction('TypeText', { text: item.text });
        } else if (item.action === 'click') {
          const point = coordinateScreen ? screenshotToPhysicalPoint(item.x, item.y, coordinateScreen) : { x: item.x, y: item.y };
          output = await desktopAction('Click', { ...point, button: item.button });
        } else if (item.action === 'scroll') {
          const point = coordinateScreen ? screenshotToPhysicalPoint(item.x, item.y, coordinateScreen) : { x: item.x, y: item.y };
          output = await desktopAction('Scroll', { ...point, delta: item.delta });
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
      feedbackState.action = { action: 'computer_sequence', status: /timed out/i.test(message) ? 'timeout' : 'failed', startedAt: new Date(startedAt).toISOString(), durationMs, completed: completed.length };
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ status: feedbackState.action.status, action: 'computer_sequence', ok: completed.length > 0 ? null : false, outcome: actionAttempted ? 'partial' : 'not_executed', completed: completed.length, actions: completed, error: message, durationMs }, null, 2) }] };
    }
  });

  server.registerTool('computer_monitor', {
    description: 'Capture one or more sequential desktop frames for visual monitoring. Returns PNG images; this is a bounded snapshot operation, not a background stream.',
    inputSchema: z.object({ frames: z.number().int().min(1).max(12).default(3), intervalMs: z.number().int().min(66).max(2000).default(125) }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ frames, intervalMs }) => {
    try {
      requireSession();
      controlApi.ensureAiAllowed();
      const screen = JSON.parse(await desktopAction('ScreenInfo'));
      const geometry = getScreenshotGeometry(screen);
      const startedAt = Date.now();
      const content = [];
      const capturedAt = [];
      for (let index = 0; index < frames; index++) {
        controlApi.ensureAiAllowed();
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
      controlApi.ensureAiAllowed();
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
      controlApi.ensureAiAllowed();
      let baselineHash = feedbackState.hash;
      if (!baselineHash) {
        const baselineFrame = await grabJpeg(quality, maxWidth);
        baselineHash = hashFrame(baselineFrame);
        feedbackState.hash = baselineHash;
        feedbackState.at = Date.now();
        feedbackState.frameBytes = baselineFrame.length;
      }
      const pollMs = 120;
      while (Date.now() - startedAt < timeoutMs) {
        const remaining = timeoutMs - (Date.now() - startedAt);
        await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, Math.max(0, remaining))));
        const frame = await grabJpeg(quality, maxWidth);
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

  server.registerTool('computer_stream_start', {
    description: 'Start the live MJPEG screen stream on the local Bearer-authenticated HTTP endpoint. Frames are captured only while a client is connected to streamUrl or polling latestUrl; identical consecutive frames are not resent.',
    inputSchema: z.object({ fps: z.number().int().min(1).max(15).default(8), quality: z.number().int().min(20).max(100).default(60), maxWidth: z.number().int().min(320).max(3840).default(DEFAULT_SCREENSHOT_MAX_WIDTH) }),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async (options) => {
    try { requireSession(); controlApi.ensureAiAllowed(); return textResult(stream().start(options)); }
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
    try { return textResult({ sessionActive: Boolean(session?.active), ...stream().snapshot() }); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_control_status', {
    description: 'Report the desktop Control Owner (AI, USER, NONE), generation counter, and whether the physical-input guard and take/return hotkeys are active.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => textResult({ ...controlApi.status(), sessionActive: Boolean(session?.active) }));

  server.registerTool('computer_take_control', {
    description: 'Hand the desktop to the user: cancel queued desktop actions immediately, stop the screen stream, block AI desktop actions, and set Control Owner to USER. The user can also trigger this with Ctrl+Alt+Q or with any physical mouse/keyboard input while AI owns control.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => textResult({ ...controlApi.takeControl('tool'), sessionActive: Boolean(session?.active) }));

  server.registerTool('computer_return_control', {
    description: 'Return desktop control to the AI after the user agrees. Sets Control Owner to AI when a Computer Use session is active, otherwise NONE. The user can also trigger this with Ctrl+Alt+R.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => textResult({ ...controlApi.returnControl('tool'), sessionActive: Boolean(session?.active) }));

  server.registerTool('computer_emergency_stop', {
    description: 'Emergency stop: take desktop control for the user, cancel queued actions, stop the screen stream, and end the Computer Use session. Call computer_return_control and computer_start to resume.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => {
    controlApi.emergencyStop();
    if (session?.active) session = { ...session, active: false, stoppedAt: new Date().toISOString() };
    resetFeedback();
    controlApi.setSessionActive(false);
    return textResult({ stopped: true, ...controlApi.status(), sessionActive: false });
  });

  return { enabled: true };
}
