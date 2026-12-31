# Webhook source binding decisions

- Reuse ADR-081's hub source and session paths. Keep webhook values in memory with the same generation and sequence counter as polled sources; webhooks have no polling or persistence.
- Project each webhook module to a local literal for 1.0 and 1.1 sessions, and subscribe those sessions only to sources present in their projected scene. This prevents values leaking through either snapshots or live updates.
- Replay the full affected scene and its current data at session boundaries, so a display can replace a cached representation from a different negotiated version without accepting equal-revision live scene replacements.
