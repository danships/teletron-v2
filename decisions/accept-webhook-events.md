# Accept webhook events decisions

- Configure hooks in `HUB_WEBHOOKS` as a JSON array with `id`, `type`, `category` and `secretEnv`. This keeps credentials in separately named environment variables and makes the optional host configuration bounded and explicit.
- Reuse the bounded HTTP reader and shared listener; keep a bounded in-process queue and latest values in memory. ADR-081 records the reuse-versus-build decision and PR 8 supplies the live subscriber.

- Use monotonic time for rate-limit refill so wall-clock corrections do not alter available tokens.
