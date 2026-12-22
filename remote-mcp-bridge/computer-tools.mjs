import path from 'node:path';

function textResult(value) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}
function errorResult(error) {
  return { isError: true, content: [{ type: 'text', text: String(error?.message || error) }] };
}

export function registerComputerTools({ server, z, desktopAction, fs, os, enabled = true }) {
  if (!enabled) return { enabled: false };
  let session = null;
  let sessionSequence = 0;
  const requireSession = () => {
    if (!session?.active) throw new Error('Computer session is not active. Call computer_start first.');
    return session;
  };
  const capture = async () => {
    const file = path.join(os.tmpdir(), `td-computer-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.png`);
    try {
      await desktopAction('Screenshot', { outputPath: file });
      return await fs.readFile(file);
    } finally {
      await fs.rm(file, { force: true }).catch(() => {});
    }
  };

  server.registerTool('computer_start', {
    description: 'Start an explicit Computer Use session. Required before calling computer control tools.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => {
    if (session?.active) return textResult({ active: true, sessionId: session.id, startedAt: session.startedAt, alreadyActive: true });
    session = { id: String(++sessionSequence), active: true, startedAt: new Date().toISOString() };
    return textResult({ active: true, sessionId: session.id, startedAt: session.startedAt });
  });

  server.registerTool('computer_stop', {
    description: 'Stop the active Computer Use session. Further computer actions are rejected until computer_start is called again.',
    inputSchema: z.object({}),
    annotations: { destructiveHint: false, openWorldHint: false }
  }, async () => {
    if (!session?.active) return textResult({ active: false, stopped: false });
    const stoppedId = session.id;
    session = { ...session, active: false, stoppedAt: new Date().toISOString() };
    return textResult({ active: false, stopped: true, sessionId: stoppedId, stoppedAt: session.stoppedAt });
  });

  server.registerTool('computer_status', {
    description: 'Get Computer Use session state and persistent desktop worker availability.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => textResult({ enabled: true, active: Boolean(session?.active), ...(session || {}) }));

  server.registerTool('computer_screenshot', {
    description: 'Capture the full Windows virtual desktop and return a PNG image for AI visual inspection.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => {
    try { requireSession(); const data = await capture(); return { content: [{ type: 'image', data: data.toString('base64'), mimeType: 'image/png' }] }; }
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

  server.registerTool('computer_get_windows', {
    description: 'List visible top-level Windows applications with process IDs and window titles.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => {
    try { requireSession(); return textResult(JSON.parse(await desktopAction('GetWindows'))); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_focus', {
    description: 'Bring a visible Windows application window to the foreground by its process ID. Use computer_get_windows to discover process IDs.',
    inputSchema: z.object({ processId: z.number().int().positive() }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ processId }) => {
    try { requireSession(); return textResult(JSON.parse(await desktopAction('FocusWindow', { processId }))); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_click', {
    description: 'Click a physical screen coordinate.',
    inputSchema: z.object({ x: z.number().int(), y: z.number().int(), button: z.enum(['left', 'right', 'middle']).default('left') }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ x, y, button }) => {
    try { requireSession(); return textResult(await desktopAction('Click', { x, y, button })); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_move', {
    description: 'Move the mouse pointer to a physical screen coordinate without clicking.',
    inputSchema: z.object({ x: z.number().int(), y: z.number().int() }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ x, y }) => {
    try { requireSession(); return textResult(await desktopAction('Move', { x, y })); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_scroll', {
    description: 'Scroll at a physical screen coordinate. Positive delta scrolls up; negative delta scrolls down.',
    inputSchema: z.object({ x: z.number().int(), y: z.number().int(), delta: z.number().int().min(-20).max(20) }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ x, y, delta }) => {
    try { requireSession(); return textResult(await desktopAction('Scroll', { x, y, delta })); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_type', {
    description: 'Paste text into the currently focused Windows control using the clipboard.',
    inputSchema: z.object({ text: z.string().max(10000) }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ text }) => {
    try { requireSession(); return textResult(await desktopAction('TypeText', { text })); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_keypress', {
    description: 'Send a Windows SendKeys sequence to the focused application, e.g. {ENTER}, ^l, or %({TAB}).',
    inputSchema: z.object({ keys: z.string().min(1).max(100) }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ keys }) => {
    try { requireSession(); return textResult(await desktopAction('KeyPress', { key: keys })); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_drag', {
    description: 'Drag from one physical screen coordinate to another using the selected mouse button.',
    inputSchema: z.object({ fromX: z.number().int(), fromY: z.number().int(), toX: z.number().int(), toY: z.number().int(), button: z.enum(['left', 'right', 'middle']).default('left') }),
    annotations: { destructiveHint: true, openWorldHint: false }
  }, async ({ fromX, fromY, toX, toY, button }) => {
    try { requireSession(); return textResult(await desktopAction('Drag', { fromX, fromY, toX, toY, button })); }
    catch (error) { return errorResult(error); }
  });

  server.registerTool('computer_monitor', {
    description: 'Capture one or more sequential desktop frames for visual monitoring. Returns PNG images; this is a bounded snapshot operation, not a background stream.',
    inputSchema: z.object({ frames: z.number().int().min(1).max(3).default(1), intervalMs: z.number().int().min(100).max(2000).default(500) }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ frames, intervalMs }) => {
    try {
      requireSession();
      const content = [];
      for (let index = 0; index < frames; index++) {
        const data = await capture();
        content.push({ type: 'image', data: data.toString('base64'), mimeType: 'image/png' });
        if (index + 1 < frames) await new Promise(resolve => setTimeout(resolve, intervalMs));
      }
      return { content };
    } catch (error) { return errorResult(error); }
  });

  return { enabled: true };
}
