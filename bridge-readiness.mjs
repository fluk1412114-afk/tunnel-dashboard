export function resolveBridgeStatus({ marker, catalog, startupId, pidAlive, serenaEnabled = true }) {
  const validIdentity = value => value && value.startupId === startupId &&
    Number.isSafeInteger(Number(value.bridgePid ?? value.pid)) &&
    Number(value.bridgePid ?? value.pid) > 0 &&
    pidAlive(Number(value.bridgePid ?? value.pid));

  if (validIdentity(marker)) return { ...marker, source: 'readiness-marker' };
  if (!validIdentity(catalog)) return null;

  const upstreams = Array.isArray(catalog.upstreams) ? catalog.upstreams : [];
  const serena = upstreams.find(item => item?.name === 'Serena');
  const toolsCount = Array.isArray(catalog.tools) ? catalog.tools.length : Number(catalog.toolsCount) || 0;
  const ready = toolsCount > 0 && (!serenaEnabled || Boolean(serena?.connected && Number(serena.tools) > 0));
  if (!ready) return null;

  return {
    startupId,
    bridgePid: Number(catalog.pid),
    ready: true,
    toolsCount,
    upstreams,
    serenaEnabled,
    readyAt: catalog.updatedAt || null,
    source: 'tool-catalog-fallback'
  };
}
