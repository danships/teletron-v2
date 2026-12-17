# MCP transport

The hub enables MCP only with `HUB_MCP_ENABLED=true`. Set `HUB_MCP_HOST` to
the exact Host on the HTTPS request, including the port when the client sends
one. Caddy forwards the original Host to the HTTP upstream. The hub accepts
MCP only on IPv4 loopback and accepts node WebSocket upgrades on both IPv4
and IPv6 loopback. Keep the hub port unpublished.

Enabling MCP changes the non-preview hub's `/ws` listener from a wildcard
bind to `127.0.0.1` and `::1` only. Before enabling it, check where each
existing node connects, including any proxy upstreams and direct development
connections. Point same-host Caddy at `127.0.0.1`. Move direct development
connections that use another loopback alias to `127.0.0.1` or `[::1]`.

On an isolated test host, run the hub with a disposable database and agent
credentials. This Caddy fixture uses a private CA. Give the CLI the fixture
root PEM through `CODEX_CA_CERTIFICATE` and keep certificate validation on.
The host and port in this local example require `HUB_MCP_HOST=localhost:28443`.

```caddyfile
{
	admin off
	auto_https disable_redirects
	skip_install_trust
}

https://localhost:28443 {
	tls internal
	@hub path /mcp /ws
	handle @hub {
		reverse_proxy 127.0.0.1:8080
	}
	handle {
		respond 404
	}
	log_append route {http.request.uri.path}
	log {
		format filter {
			request>headers delete
			resp_headers delete
			request>uri delete
		}
	}
}
```

In the fixture, record only the method, status and known route from Caddy.
Correlate these with the hub's safe operation names. Keep request bodies,
authorization headers and CLI diagnostic logs out of the acceptance
record. See the [approved Codex CLI acceptance procedure](../specs/003-mcp-control-plane/002-mcp-transport.md#codex-cli-acceptance).

For containment, remove the exact MCP route at Caddy or set
`HUB_MCP_ENABLED=false` and restart the hub. Keep Caddy's `/ws` route active.
Removing the Caddy route leaves the hub's loopback listeners in place. To
restore the prior non-preview WebSocket bind, disable MCP and restart the hub.
The preview renderer uses its existing independent route.
