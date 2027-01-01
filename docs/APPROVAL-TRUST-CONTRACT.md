# Approval Trust Contract

Status: Experimental implementation; disabled by default.
Release target: TD v0.5.9.
Scope: `remote-mcp-bridge/` approval and Trusted Harness evidence path.

## Security boundary

TD's existing Safety Gate remains authoritative. HIGH and CRITICAL tools require either:
- a TD-issued approval token confirmed through the existing user approval flow; or
- Trusted Harness evidence, only when `TUNNEL_DASHBOARD_TRUSTED_HARNESS=1`.

An invalid Harness evidence id is rejected; it never falls back to the TD approval path. When the feature flag is absent or not `1`, Harness evidence is disabled.

## Harness registration

Harness credentials are provisioned out-of-band. They are not managed through LLM-callable MCP tools.

The Bridge loads the persisted registry from `harness-registry.json` under its configured data root before accepting MCP calls. Optional `TUNNEL_DASHBOARD_HARNESS_CREDENTIALS` JSON can provision or update records at startup. Each entry has `id`, `credential`, and optional `enabled`.

The registry stores credential hashes, not plaintext credentials. The MCP surface exposes read-only registry listing/status only. Registration and revocation are internal administrative operations; do not pass credentials as tool arguments.

## Evidence issuance and session binding

The authenticated local HTTP endpoint is `POST /approval/issue`. It requires:
- the normal Bridge Bearer token;
- the Trusted Harness feature flag;
- a registered, enabled Harness id and its credential;
- an active MCP session identified by the Bridge-issued `Mcp-Session-Id` request header.

The endpoint does not accept a caller-selected session id in the JSON body. It binds evidence to the active session header and rejects missing or unknown sessions.

Evidence is an opaque, random, in-memory, single-use identifier. It is bound to:
- the registered Harness id;
- the active Bridge-issued MCP session id;
- action name;
- canonical parameter/target/context fingerprint;
- approved risk level and expiry.

When a protected tool is called, the wrapper obtains the session id from the MCP transport context, not from tool arguments. Missing or mismatched session ids are rejected. The MCP caller supplies only `__harnessApprovalId`; it cannot override the transport session binding.

The evidence store is in memory. Evidence does not survive a Bridge restart. This implementation does not claim HMAC-signed evidence, nonce/counter sequencing, or automatic integration with Claude Code/other Harness clients. A Harness client must explicitly implement the HTTP issuance request and pass the resulting evidence id to the protected tool call.

## Consumption and revocation

Evidence is single-use and is removed after successful consumption. It is rejected when expired, replayed, bound to another session, issued for another action, or when the action fingerprint changes.

Revoking a Harness disables its credential and immediately removes all outstanding evidence for that Harness. Consumption also checks that the Harness remains enabled as a fail-closed defense.

The existing TD approval-token store and its user confirmation boundary are unchanged.

## Client compatibility

| Client path | Trusted Harness evidence | Fallback |
|---|---|---|
| HTTP MCP client with explicit Harness integration | Supported when feature flag, credential, active session header and evidence id are supplied | Invalid evidence is rejected |
| STDIO MCP client without transport session binding | Not supported by this evidence path | Existing TD approval flow |
| Unregistered Harness | Not supported | Existing TD approval flow |
| Feature flag disabled | Disabled | Existing TD approval flow |

## Verification requirements

Tests must cover:
- evidence issuance only for enabled Harnesses and non-empty session ids;
- successful single-use consumption;
- missing and mismatched session rejection;
- action, parameter, target, context and risk mismatch;
- expiry and replay;
- immediate evidence invalidation after Harness revocation;
- no LLM-callable credential registration/revocation tools;
- preservation of the existing TD approval flow.

Unit tests of the evidence store do not establish end-to-end integration with an external Harness client. That requires a real HTTP MCP session and an independently implemented Harness client.
