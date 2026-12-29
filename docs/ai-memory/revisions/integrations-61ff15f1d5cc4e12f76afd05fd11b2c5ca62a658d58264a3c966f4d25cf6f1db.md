# Integrations

## Existing project integrations

- Tunnel Client owns the configured Bridge process lifecycle.
- Serena is a local upstream when installed and configured.
- The desktop shell uses the bundled backend and shared Dashboard UI.

See [project structure](../PROJECT-STRUCTURE.md) for context. Availability depends on local configuration.

## Memory integration

Agents with local file and command access can use the memory CLI. Named commands are local CLI operations. No MCP server registration or remote access is provided by this layer.