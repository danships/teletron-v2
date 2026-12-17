# ADR-072: Guard recovery with the observed credential status

- Status: Proposed
- Date: 2026-12-17
- Source: [S3-PR1](../specs/003-mcp-control-plane/001-agent-credentials.md)

A lost bearer is replaced by rotation after the operator checks the stored
agent status. Another maintenance command can run between that check and
the recovery attempt.

Reuse the stored token ID, the revocation state and the VPS maintenance lock.
Guarded rotation compares the operator's expectation to the current record under
that lock before generating a bearer. An intervening rotation changes the ID
and an intervening revoke changes the state. A mismatch leaves the row intact.
To retry revocation of a specific token, compare its ID under the same lock.
The revocation state can change between the original request and the retry, so
revoking the same already-revoked token succeeds without writing.

A separate recovery operation or persisted revision counter would duplicate
information already available through `list` and require another contract.
