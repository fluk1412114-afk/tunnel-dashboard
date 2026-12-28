/**
 * Phase 1 — Context Engine
 * Merges native screen capture, UI Automation tree, foreground window,
 * process information, and desktop geometry into a single snapshot.
 *
 * Rules:
 * - Never rely on image or UIA alone when both can be checked.
 * - Handle missing UIA, window changes, off-screen elements, coordinate mismatch.
 * - Return structured warnings so callers can decide how to proceed.
 */

/**
 * @typedef {Object} UiaElement
 * @property {string} name
 * @property {string} [automationId]
 * @property {string} [controlType]
 * @property {{ left:number, top:number, width:number, height:number }|null} bounds
 */

/**
 * @typedef {Object} WindowInfo
 * @property {string|null} windowHandle
 * @property {number|null} processId
 * @property {string|null} processName
 * @property {string|null} title
 * @property {boolean} isForeground
 * @property {'minimized'|'maximized'|'normal'|'unknown'} state
 * @property {{ left:number, top:number, width:number, height:number }|null} bounds
 */

/**
 * @typedef {Object} ContextSnapshot
 * @property {string} capturedAt          ISO timestamp
 * @property {boolean} hasFrame           Whether a visual frame was captured
 * @property {boolean} hasUia             Whether a UIA tree was captured
 * @property {WindowInfo|null} foreground
 * @property {UiaElement[]} uiaElements
 * @property {{ screenWidth:number, screenHeight:number, dpiScale:number }|null} geometry
 * @property {string[]} warnings          Non-fatal issues found during capture
 */

/**
 * Capture a unified context snapshot.
 *
 * @param {object} opts
 * @param {() => Promise<Buffer|null>} opts.captureFrame   Capture a JPEG frame; null = unavailable
 * @param {(action:string, options?:object) => Promise<string>} opts.desktopAction  Desktop IPC
 * @param {object} [opts.geometry]   Pre-resolved geometry; if absent we call ScreenInfo
 * @returns {Promise<ContextSnapshot>}
 */
export async function captureContext({ captureFrame, desktopAction, geometry = null }) {
  const warnings = [];
  const capturedAt = new Date().toISOString();

  // ── 1. Visual frame ────────────────────────────────────────────────────────
  let hasFrame = false;
  if (captureFrame) {
    try {
      const frame = await captureFrame();
      hasFrame = frame != null && frame.length > 0;
      if (!hasFrame) warnings.push('Frame capture returned empty; proceeding with UIA only.');
    } catch (error) {
      warnings.push('Frame capture failed: ' + error.message);
    }
  }

  // ── 2. Desktop geometry ────────────────────────────────────────────────────
  let resolvedGeometry = geometry;
  if (!resolvedGeometry) {
    try {
      const raw = await desktopAction('ScreenInfo', {});
      resolvedGeometry = parseScreenInfo(raw);
    } catch (error) {
      warnings.push('ScreenInfo failed: ' + error.message);
    }
  }

  // ── 3. Foreground window ───────────────────────────────────────────────────
  let foreground = null;
  try {
    const raw = await desktopAction('GetForegroundWindow', {});
    foreground = parseForegroundWindow(raw);
  } catch (error) {
    warnings.push('GetForegroundWindow failed: ' + error.message);
  }

  // ── 4. UIA tree ────────────────────────────────────────────────────────────
  let uiaElements = [];
  let hasUia = false;
  try {
    const raw = await desktopAction('AccessibilityTree', {});
    uiaElements = parseUiaTree(raw);
    hasUia = uiaElements.length > 0;
    if (!hasUia) warnings.push('UIA tree returned no elements; app may be inaccessible.');
  } catch (error) {
    warnings.push('AccessibilityTree failed: ' + error.message);
  }

  // ── 5. Cross-validate UIA bounds vs. screen geometry ──────────────────────
  if (hasUia && resolvedGeometry) {
    const { screenWidth, screenHeight } = resolvedGeometry;
    let offScreen = 0;
    for (const el of uiaElements) {
      if (!el.bounds) continue;
      const { left, top, width, height } = el.bounds;
      if (left + width < 0 || top + height < 0 || left > screenWidth || top > screenHeight) offScreen++;
    }
    if (offScreen > 0) warnings.push(`${offScreen} UIA element(s) have off-screen bounds; coordinates may be stale.`);
  }

  // ── 6. Require at least one source ────────────────────────────────────────
  if (!hasFrame && !hasUia) {
    warnings.push('Neither frame nor UIA data is available; context is blind.');
  } else if (!hasFrame) {
    warnings.push('No visual frame; relying on UIA only.');
  } else if (!hasUia) {
    warnings.push('No UIA data; relying on visual frame only.');
  }

  return { capturedAt, hasFrame, hasUia, foreground, uiaElements, geometry: resolvedGeometry, warnings };
}

/**
 * Find a UIA element by AutomationId, Name, or ControlType and return it
 * together with a validity check against the current screen geometry.
 *
 * @param {ContextSnapshot} snapshot
 * @param {{ automationId?:string, name?:string, controlType?:string }} selector
 * @returns {{ element: UiaElement|null, offScreen: boolean, warnings: string[] }}
 */
export function findElement(snapshot, selector) {
  const warnings = [];
  const { automationId, name, controlType } = selector;

  const matches = snapshot.uiaElements.filter(el => {
    if (automationId && el.automationId !== automationId) return false;
    if (name && el.name !== name) return false;
    if (controlType && el.controlType !== controlType) return false;
    return true;
  });

  if (matches.length === 0) {
    warnings.push('Element not found in UIA tree: ' + JSON.stringify(selector));
    return { element: null, offScreen: false, warnings };
  }
  if (matches.length > 1) {
    warnings.push(`${matches.length} UIA elements matched selector; using first.`);
  }

  const element = matches[0];
  let offScreen = false;
  if (element.bounds && snapshot.geometry) {
    const { left, top, width, height } = element.bounds;
    const { screenWidth, screenHeight } = snapshot.geometry;
    offScreen = left + width < 0 || top + height < 0 || left > screenWidth || top > screenHeight;
    if (offScreen) warnings.push('Matched element is outside screen bounds; it may have moved.');
  }

  return { element, offScreen, warnings };
}

/**
 * Verify a target coordinate against UIA + geometry before an action.
 * Returns { ok, warnings }.
 *
 * @param {ContextSnapshot} snapshot
 * @param {{ x:number, y:number }} point     Physical screen coordinate
 * @param {string|null} expectedWindowHandle Window handle expected to be foreground
 */
export function verifyTargetBeforeAction(snapshot, { x, y }, expectedWindowHandle = null) {
  const warnings = [];

  // Check foreground window
  if (expectedWindowHandle && snapshot.foreground) {
    if (snapshot.foreground.windowHandle !== String(expectedWindowHandle)) {
      warnings.push('Foreground window changed since context was captured.');
    }
  }

  // Check coordinate is within screen bounds
  if (snapshot.geometry) {
    const { screenWidth, screenHeight } = snapshot.geometry;
    if (x < 0 || y < 0 || x > screenWidth || y > screenHeight) {
      return { ok: false, warnings: [...warnings, `Target (${x},${y}) is outside screen bounds ${screenWidth}x${screenHeight}.`] };
    }
  }

  // Check whether any UIA element covers the target point
  const covering = snapshot.uiaElements.filter(el => {
    if (!el.bounds) return false;
    const { left, top, width, height } = el.bounds;
    return x >= left && x <= left + width && y >= top && y <= top + height;
  });

  if (snapshot.hasUia && covering.length === 0) {
    warnings.push(`No UIA element covers (${x},${y}); target may be over a non-accessible region.`);
  }

  return { ok: true, warnings };
}

// ── Parsers ────────────────────────────────────────────────────────────────

function parseScreenInfo(raw) {
  if (!raw) return null;
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return {
      screenWidth: Number(data.screenWidth || data.width || data.ScreenWidth || 1920),
      screenHeight: Number(data.screenHeight || data.height || data.ScreenHeight || 1080),
      dpiScale: Number(data.dpiScale || data.DpiScale || 1.0)
    };
  } catch {
    return null;
  }
}

function parseForegroundWindow(raw) {
  if (!raw) return null;
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    // desktop-worker.ps1 GetForegroundWindowInfo returns [handle, pid, title]
    if (Array.isArray(data)) {
      const [handle, pid, title] = data;
      return {
        windowHandle: handle != null ? String(handle) : null,
        processId: pid != null ? Number(pid) : null,
        processName: null,
        title: title != null ? String(title) : null,
        isForeground: true,
        state: 'unknown',
        bounds: null
      };
    }
    return {
      windowHandle: data.windowHandle != null ? String(data.windowHandle) : null,
      processId: data.processId != null ? Number(data.processId) : null,
      processName: data.processName != null ? String(data.processName) : null,
      title: data.title != null ? String(data.title) : null,
      isForeground: data.isForeground !== false,
      state: data.state || (data.minimized ? 'minimized' : data.maximized ? 'maximized' : 'normal'),
      bounds: data.bounds || null
    };
  } catch {
    return null;
  }
}

function parseUiaTree(raw) {
  if (!raw) return [];
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    // Worker returns { nodes: [...] }; also accept a bare array or legacy { elements } / { children }.
    const list = Array.isArray(data) ? data : (data.nodes || data.elements || data.children || []);
    return list.map(el => ({
      name: String(el.name || el.Name || ''),
      automationId: el.automationId || el.AutomationId || undefined,
      controlType: el.controlType || el.ControlType || undefined,
      bounds: parseBounds(el.bounds || el.Bounds || el.boundingRectangle || null)
    }));
  } catch {
    return [];
  }
}

function parseBounds(raw) {
  if (!raw) return null;
  if (Array.isArray(raw) && raw.length === 4) {
    const [left, top, width, height] = raw.map(Number);
    return { left, top, width, height };
  }
  if (typeof raw === 'object') {
    const left = Number(raw.left ?? raw.x ?? raw.Left ?? raw.X ?? 0);
    const top = Number(raw.top ?? raw.y ?? raw.Top ?? raw.Y ?? 0);
    const width = Number(raw.width ?? raw.Width ?? raw.right - left ?? 0);
    const height = Number(raw.height ?? raw.Height ?? raw.bottom - top ?? 0);
    return { left, top, width, height };
  }
  return null;
}
