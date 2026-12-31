import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

export function createClaudeBridgeSupervisor({
  entry, root, dataRoot, serenaExe, serenaEnabled = () => true, project, logFile,
  nodePath = process.execPath, host = process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP_HOST || '127.0.0.1',
  port = Number(process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP_PORT || 38472), instanceId = 'legacy',
  enabled = process.env.TUNNEL_DASHBOARD_CLAUDE_HTTP !== '0', skipHandover = false, skipEdgeListener = false,
  isTunnelReady = async () => false, fetchImpl = fetch, spawnImpl = spawn
}) {
  const httpPort = Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 38472;
  let child = null;
  let starting = null;
  let stopping = false;
  let paused = false;
  let lastExit = null;
  let lastError = '';
  let gatewayDownSince = 0;

  async function gatewayHealth() {
    try {
      const response = await fetchImpl(`http://${host}:${httpPort}/health`, { signal: AbortSignal.timeout(900) });
      if (!response.ok) return false;
      const payload = await response.json();
      return payload?.status === 'ok' && payload?.service === 'remote-mcp-bridge' && payload?.transport === 'streamable-http';
    } catch { return false; }
  }

  function childRunning() {
    return Boolean(child && child.exitCode === null && child.signalCode === null);
  }

  async function status() {
    const ready = await gatewayHealth();
    const tunnel = await isTunnelReady().catch(() => false);
    return {
      ready,
      enabled,
      endpoint: `http://${host}:${httpPort}/mcp`,
      healthUrl: `http://${host}:${httpPort}/health`,
      transport: 'streamable-http',
      authentication: 'bearer',
      managedBy: tunnel ? 'tunnel-client' : childRunning() ? 'dashboard' : ready ? 'existing-bridge' : 'not-running',
      pid: childRunning() ? child.pid : null,
      lastExit,
      error: lastError || undefined
    };
  }

  async function ensureStarted() {
    if (!enabled) return { started: false, disabled: true };
    if (stopping) return { started: false, stopping: true };
    if (paused) return { started: false, paused: true };
    if (await gatewayHealth()) {
      gatewayDownSince = 0;
      const tunnel = await isTunnelReady().catch(() => false);
      return { started: false, ready: true, managedBy: tunnel ? 'tunnel-client' : childRunning() ? 'dashboard' : 'existing-bridge' };
    }
    const tunnelReady = await isTunnelReady().catch(() => false);
    if (tunnelReady) {
      if (!gatewayDownSince) gatewayDownSince = Date.now();
      if (Date.now() - gatewayDownSince < 60000) return { started: false, ready: false, managedBy: 'tunnel-client', waiting: true };
      // The Tunnel is listening but no Bridge served the gateway for 60 s: take over instead of waiting forever.
    } else gatewayDownSince = 0;
    if (childRunning()) return { started: false, ready: false, managedBy: 'dashboard', pid: child.pid };
    if (starting) return starting;

    starting = (async () => {
      await fs.access(entry);
      await fs.mkdir(path.dirname(logFile), { recursive: true });
      const log = await fs.open(logFile, 'a');
      try {
        const managedChild = spawnImpl(nodePath, [entry], {
          cwd: root,
          env: {
            ...process.env,
            TUNNEL_DASHBOARD_PROJECT: typeof project === 'function' ? await project() : project,
            TUNNEL_DASHBOARD_MEMORY_PROJECT: process.env.TUNNEL_DASHBOARD_MEMORY_PROJECT || '',
            TUNNEL_DASHBOARD_SERENA_EXE: serenaExe,
            TUNNEL_DASHBOARD_SERENA_ENABLED: (typeof serenaEnabled === 'function' ? await serenaEnabled() : serenaEnabled) ? '1' : '0',
            TUNNEL_DASHBOARD_DATA_DIR: dataRoot,
            TUNNEL_DASHBOARD_INSTANCE_ID: instanceId,
            TUNNEL_DASHBOARD_CLAUDE_HTTP: enabled ? '1' : '0',
            TUNNEL_DASHBOARD_CLAUDE_HTTP_HOST: host,
            TUNNEL_DASHBOARD_CLAUDE_HTTP_PORT: String(httpPort),
            TUNNEL_DASHBOARD_BRIDGE_STATUS_FILE: '',
            TUNNEL_DASHBOARD_STARTUP_ID: '',
            TUNNEL_DASHBOARD_SKIP_HANDOVER: skipHandover ? '1' : '0',
            TUNNEL_DASHBOARD_SKIP_EDGE_LISTENER: skipEdgeListener ? '1' : '0'
          },
          stdio: ['pipe', 'ignore', log.fd],
          windowsHide: true
        });
        child = managedChild;
        managedChild.stdin?.on('error', () => {});
        managedChild.once('error', error => {
          if (child === managedChild) lastError = String(error?.message || error);
        });
        managedChild.once('exit', (code, signal) => {
          if (child === managedChild) child = null;
          lastExit = { code, signal, at: new Date().toISOString() };
        });
        lastError = '';
        lastExit = null;
        return { started: true, pid: managedChild.pid, managedBy: 'dashboard' };
      } finally {
        await log.close();
      }
    })().finally(() => { starting = null; });
    return starting;
  }

  async function stop() {
    stopping = true;
    if (starting) await starting.catch(() => {});
    const active = child;
    if (!active || !childRunning()) return { stopped: false, alreadyStopped: true };
    await new Promise(resolve => {
      let settled = false;
      const finish = () => { if (settled) return; settled = true; clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => {
        try { if (active.exitCode === null && active.signalCode === null) active.kill(); } catch {}
        finish();
      }, 5000);
      active.once('exit', finish);
      try { active.stdin?.end(); } catch { finish(); }
    });
    if (child === active && (active.exitCode !== null || active.signalCode !== null)) child = null;
    return { stopped: !childRunning() };
  }

  function pause() { paused = true; }
  function resume() { paused = false; stopping = false; }

  return { ensureStarted, status, stop, pause, resume };
}