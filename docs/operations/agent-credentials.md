# Agent credentials on the VPS

Run the production hub and credential maintenance through `scripts/vps/hub` and
`scripts/vps/agent-admin` from the built release checkout. Both take the same
exclusive, nonblocking Linux util-linux `flock` before Node starts. The lock lasts
until the process exits, including while the hub shuts down its database. Exit
status 75 means the other process still holds the lock. Preview and development
use their existing launchers and isolated databases.

## First installation

1. Stop the hub service and verify that the old hub process exited before
   changing its launcher or using maintenance. Disable any other production
   launcher, including direct `node` or `pnpm start` commands.
2. With the actual service user and group substituted for `teletron`, create a
   private directory and pre-create the permanent lock once.

   ```sh
   sudo install -d -o teletron -g teletron -m 0700 /var/lib/teletron/lock
   sudo -u teletron sh -c 'umask 077; set -C; : > /var/lib/teletron/lock/hub.lock'
   ```

   Keep this file and inode across deploys, stops, and restarts. Never delete,
   replace, or move it to clear a lock. Keep the parent path controlled by the
   host administrator. Keep `DATABASE_URL` in the release root's owner-only `.env`
   or supply it through the service owner's protected environment.

3. Configure the service to run as that owner with its Node 24 binary on `PATH`.
   Set `ExecStart=/usr/bin/bash /absolute/release/path/scripts/vps/hub` in the
   service unit, reload systemd, then start the hub through the updated service.
   Use the same release and database configuration for maintenance.

## Maintenance window

Stop the service and verify that it has exited. The wall can continue from its
cache during the outage. For emergency containment, first close Caddy access or
stop the hub. Run these commands as the service owner from a private interactive
terminal with recording disabled. Choose the applicable operation.

```sh
bash scripts/vps/agent-admin list
bash scripts/vps/agent-admin issue NAME
bash scripts/vps/agent-admin rotate NAME
bash scripts/vps/agent-admin revoke NAME
```

Issue reserves a name permanently. Rotate preserves the agent ID, replaces the
credential immediately, and can reactivate a revoked agent. `revoke NAME`
intentionally revokes whichever credential is current when the command takes
the lock.

Assign one operator to own each agent's issuance or rotation and delivery.
Coordinate other credential changes for that agent with the operator until
delivery is complete. The VPS lock ends when `agent-admin` exits. Client
installation follows outside the lock.

1. Issue or rotate in the private terminal. The command displays the bearer
   once after database readback. Note its non-secret `token_id` from the
   successful command's audit record.
2. Before installing, run `list` and confirm that the current `token_id`
   matches and `revoked_at` is `null`. If the credential was superseded or
   revoked, stop without installing the older bearer and coordinate recovery
   with the operator responsible for the current state.
3. Save the bearer directly to the intended client's secret store. Keep it out
   of command arguments, captured terminal output and logs. Run `list` again
   and confirm the installed bearer's token ID is still current and active
   before marking delivery complete. If the status changed, coordinate recovery
   before completing maintenance.

Restart the hub through the service when maintenance is complete.

## Recover lost output

1. Keep the hub stopped and run `bash scripts/vps/agent-admin list`. After a
   failed issue, retry `issue` if the name is absent.
2. Before rotating to recover a missing bearer, confirm that the listed
   `token_id` matches evidence from the interrupted invocation, such as its
   successful issue or rotate audit record. The guard detects changes after
   `list` only. If you cannot attribute the listed credential to the interrupted
   issuance, stop recovery. Rotate the listed credential only after making a
   fresh decision to replace it and invalidate any bearer already delivered.
3. If the credential you intend to replace has `revoked_at` set to `null`, run
   the guarded rotation with its listed token ID in the private terminal.

   ```sh
   bash scripts/vps/agent-admin rotate NAME TOKEN_ID active
   ```

4. If the command reports that the status changed, it issued no bearer. List
   again and review the new state before acting. Leave an intervening replacement
   or revocation in place unless you explicitly intend to supersede it. To
   deliberately reactivate a reported revoked credential, use its listed token
   ID with `revoked` in place of `active`.

## Retry a revoke

When revoking a specific credential, take its `token_id` from `list`, record it,
and use it for the original command and any retry.

```sh
bash scripts/vps/agent-admin revoke NAME TOKEN_ID
```

The command checks the ID under the maintenance lock. It succeeds if that token
is already revoked. If the ID changed, the command leaves the replacement in
place. If you cannot identify the original target of a failed revoke, stop and
review the current status before making a fresh revocation decision.
