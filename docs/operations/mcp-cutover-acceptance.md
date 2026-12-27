# S3-PR10 IPC-free test-hub acceptance

- **Tested build** `e96b528bb2a9ea3a781f69dd7bb1e191bcf361f7` from a clean source export. Node.js 24.22.2, Caddy 2.11.9 and MySQL 8.4.13.
- **Cutover prerequisite** Fresh `origin/main` contained `ab6f4140d5166113b138f1257c6524a536524b81`. The [merged wall-cutover PR](https://github.com/danships/teletron-v2/pull/41) records the verified backup restore, legacy records, TLS inventory, WSS reconnect and prior static recovery.
- **Packaging and startup** The fresh image contained the hub and `agent-admin.js`, with no temporary node, scene or schedule executables or IPC modules. The hub started with MCP enabled and disabled without the retired socket setting. No hub-owned named Unix socket was open or created in either mode.
- **Routes and credentials** An isolated Caddy CA served `https://localhost:28443` with exact `/mcp` and `/ws` routes to `127.0.0.1:28441`. The authenticated MCP SDK discovered 19 tools, including all eight command replacements. Unauthenticated `/mcp` returned 401 when enabled. `/mcp/` and `/control` returned 404. The packaged host command issued the disposable bearer with the hub stopped, and a concurrent maintenance invocation exited with lock status 75.
- **Containment and recovery** While a `done` schedule was active, restarting with MCP disabled made the authenticated tool request through Caddy return 404. The wall reloaded the offline cache and reconnected over WSS with its existing node credential. After restarting the same compatible build with MCP enabled, authenticated `v1_display_status` reported the same active version and a ready display. Scene and schedule restore provenance and the persisted `done` entry survived.
- **Static outcome** `v1_schedule_disable` received the observed active version and saved static pin. Status showed the active pointer cleared, the candidate retained and the intended pin assigned. The wall SSE revisions were **2 → 3 → 3 → 4 → 6 → 6** for initial static, scheduled, offline cache, contained reconnect, recovered static and final reconnect. The retained schedule still had the completion entry and restore provenance after disable.

AT-MCP07 passed on the isolated test hub. The evidence covers the fixture wall
and disposable credentials. Production deployment and physical Pi/Caddy sign-off
remain pending.
