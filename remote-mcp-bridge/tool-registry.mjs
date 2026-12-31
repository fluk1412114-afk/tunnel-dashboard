export const TOOL_META_KEY = 'com.td.tool';

export const CORE_GROUPS = Object.freeze([
  'Computer Control',
  'Development',
  'System Operations',
  'Memory & Skills',
  'Task Runtime',
  'Unified Security Gate',
]);

export const REGISTRY_GROUPS = Object.freeze([...CORE_GROUPS, 'Upstream', 'Unclassified']);
export const CAPABILITIES = Object.freeze(['read', 'write', 'run', 'delete', 'network', 'desktop', 'unknown']);
export const PRIVILEGE_LEVELS = Object.freeze(['user', 'administrator']);

function isCompleteMetadata(value) {
  return Boolean(
    value &&
    REGISTRY_GROUPS.includes(value.group) &&
    typeof value.sourceModule === 'string' &&
    value.sourceModule.trim() &&
    CAPABILITIES.includes(value.capability) &&
    PRIVILEGE_LEVELS.includes(value.privilege ?? 'user') &&
    value.group !== 'Unclassified'
  );
}

/**
 * Give a registration module an explicit metadata context without changing
 * the MCP SDK registerTool signature or each individual handler.
 * Metadata is carried in the MCP-supported Tool._meta extension field.
 */
export function withToolMetadata(server, { group, sourceModule, capabilities = {}, defaultCapability = 'unknown', privileges = {}, defaultPrivilege = 'user' }) {
  if (!REGISTRY_GROUPS.includes(group) || group === 'Unclassified') {
    throw new TypeError(`Invalid registration group: ${group}`);
  }
  if (typeof sourceModule !== 'string' || !sourceModule.trim()) {
    throw new TypeError('sourceModule must be a non-empty string.');
  }
  return {
    registerTool(name, config, handler) {
      const existingMeta = config?._meta && typeof config._meta === 'object' && !Array.isArray(config._meta)
        ? config._meta
        : {};
      const metadata = {
        group,
        sourceModule,
        capability: CAPABILITIES.includes(capabilities[name]) ? capabilities[name] : (CAPABILITIES.includes(defaultCapability) ? defaultCapability : 'unknown'),
        privilege: PRIVILEGE_LEVELS.includes(privileges[name]) ? privileges[name] : (PRIVILEGE_LEVELS.includes(defaultPrivilege) ? defaultPrivilege : 'user'),
      };
      return server.registerTool(name, {
        ...config,
        _meta: { ...existingMeta, [TOOL_META_KEY]: metadata },
      }, handler);
    },
  };
}

/**
 * Build a deterministic registry from the same triples used by the MCP server.
 * Missing/incomplete metadata is deliberately visible as Unclassified/unknown.
 */
export function buildToolRegistry(toolDefinitions, toolMetadata, classifyRisk, onWarning = () => {}) {
  const registry = [];
  for (const [name, config] of toolDefinitions) {
    const candidate = toolMetadata?.get(name) ?? config?._meta?.[TOOL_META_KEY];
    const complete = isCompleteMetadata(candidate);
    if (!complete) onWarning(name);
    const metadata = complete
      ? candidate
      : { group: 'Unclassified', sourceModule: 'unknown', capability: 'unknown' };
    registry.push({
      name,
      group: metadata.group,
      capability: metadata.capability,
      riskLevel: classifyRisk(name, {}),
      deprecated: name.startsWith('desktop_'),
      upstream: metadata.group === 'Upstream',
      sourceModule: metadata.sourceModule,
      privilege: PRIVILEGE_LEVELS.includes(metadata.privilege) ? metadata.privilege : 'user',
    });
  }
  return registry;
}

export function verifyToolRegistry(toolDefinitions, registry) {
  const registeredNames = toolDefinitions.map(([name]) => name);
  const registryNames = registry.map(entry => entry.name);
  const duplicates = registryNames.filter((name, index) => registryNames.indexOf(name) !== index);
  const missing = registeredNames.filter(name => !registryNames.includes(name));
  const extra = registryNames.filter(name => !registeredNames.includes(name));
  return {
    ok: duplicates.length === 0 && missing.length === 0 && extra.length === 0 &&
      registryNames.length === registeredNames.length,
    registeredCount: registeredNames.length,
    registryCount: registryNames.length,
    duplicates: [...new Set(duplicates)],
    missing,
    extra,
  };
}
