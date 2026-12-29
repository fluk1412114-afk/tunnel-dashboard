# Architecture

## Project context

TD is a Windows-focused local dashboard. The shared `index.html` provides the web UI. `server.mjs` serves the Dashboard and coordinates local processes. The Windows desktop shell in `apps/desktop/` hosts the shared UI.

## Relationships

The Dashboard coordinates the Tunnel Client. The client owns the Bridge process lifecycle. The internal `remote-mcp-bridge/` module connects local tools and Serena when configured.

## Memory architecture

All agents read `docs/ai-memory/`. The local CLI uses Markdown files and a shared filesystem lock. It checks content revisions before replacing files. No Docker or database is required. The existing MCP Bridge registers memory tools through remote-mcp-bridge/memory-tools.mjs. It delegates operations to the local CLI.

## References

- [Project structure](../PROJECT-STRUCTURE.md)
- [Desktop architecture](../DESKTOP-ARCHITECTURE.md)
- [Multi-Tunnel architecture](../MULTI-TUNNEL-ARCHITECTURE.md)
