# Components

| Component | Location | Responsibility |
|---|---|---|
| Dashboard UI | index.html | Shared user interface |
| Dashboard backend | server.mjs | Local API and process coordination |
| Desktop shell | apps/desktop/ | Windows Tauri host for shared UI |
| Bridge | remote-mcp-bridge/ | Internal MCP process and tool aggregation |
| Scripts | scripts/ | Startup and build workflows |
| Central Memory | docs/ai-memory/ | Shared project context and handoffs |
| Memory CLI | scripts/td-memory.mjs | Local Markdown read and write operations |