# Security Policy and Boundaries

## Supported security posture

TD is a Windows-focused local-first application. The Dashboard backend currently binds to `127.0.0.1:3211`; this loopback binding is an intentional boundary. Do not expose it to a LAN or the public Internet without a separately reviewed design.

Credentials and user-specific operational state belong in Windows user-data locations. Never commit, print in logs, place in documentation, or package populated credentials and Tunnel profiles.

## Sensitive areas

- Tunnel IDs, API keys, tokens and DPAPI-protected credential material.
- Tunnel profiles, user settings, usage/session records and operational logs.
- Process creation, termination, elevation and privileged helper execution.
- MCP tool registration, authorization, approval evidence and session binding.
- Blood worker IPC, executable integrity and process ownership.
- Installer scope, helper ACLs, manifests and pinned binary hashes.

## Required practices

- Validate input at trust boundaries and fail closed when authorization cannot be established.
- Do not expose generic shell or raw privileged execution as an unauthenticated service.
- Loopback-only binding is not a substitute for authentication or authorization.
- Verify process identity/ownership before terminating processes.
- Keep IPC protocols bounded, versioned and capability-scoped.
- Preserve the pinned SHA-256 verification and ACL protections for the privileged helper and production Blood binaries.
- Do not weaken tests, manifests or installer checks to make a build pass.
- Do not copy secrets from AppData into fixtures or diagnostics.

## Authorization documentation warning

Security specifications in `docs/` describe intended or previously verified contracts. The current working tree may contain uncommitted changes to tool authorization modules. Before relying on a specific Safety Gate, approval or Trusted Harness behavior, inspect the current implementation, its tests and the active diff. Do not infer that a control is present solely because an older specification describes it.

Relevant references: `docs/APPROVAL-TRUST-CONTRACT.md`, `docs/PRIVILEGED-EXECUTION-SPEC.md`, `docs/tool-gateway-spec.md`, and `docs/BLOOD-CORE-ARCHITECTURE.md`.

## Reporting a vulnerability

Do not publish credentials, exploit details against a live system, or private user data in an issue. Provide a minimal reproduction with secrets and personal data removed. For sensitive issues, use the repository owner's private reporting channel.
