# Webhook source binding decisions

- Reuse ADR-081's hub source and session paths. Keep webhook values in memory with the same generation and sequence counter as polled sources; webhooks have no polling or persistence.
- Project each webhook module to a local literal for 1.0 and 1.1 sessions, and subscribe those sessions only to sources present in their projected scene. This prevents values leaking through either snapshots or live updates.
- Replay the full affected scene and its current data at session boundaries, so a display can replace a cached representation from a different negotiated version without accepting equal-revision live scene replacements.
- On equal-revision reconciliation, retain snapshots only when the module keeps the same source, and merge inline snapshots by revision. This preserves separately delivered data without carrying values into a changed or local module.
- Upgrade the existing production ws dependency to 8.23.4 to resolve the reported audit advisories.
- Keep matching cached pull-source snapshots through a hub restart until a current-generation update arrives. An offline node can continue rendering cached webhook values, but drops old-generation webhook snapshots when it reconciles a scene with the restarted hub. Current-generation snapshots replace older-generation snapshots regardless of sequence.
