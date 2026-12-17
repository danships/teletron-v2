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
credential immediately, and can reactivate a revoked agent. Revoke can be
repeated safely. Issue and rotate display the new bearer once on the controlling
terminal after database readback. Save it directly to the intended client's
secret store. Keep it out of command arguments, captured terminal output and logs.
Restart the hub through the service when maintenance is complete.

## Recover lost output

1. Keep the hub stopped and run `bash scripts/vps/agent-admin list`. After a
   failed issue, retry `issue` if the name is absent. A failed revoke can be
   repeated after checking status.
2. If the listed credential could be the one whose bearer you missed and its
   `revoked_at` is `null`, copy its `token_id` and run the guarded rotation in
   the private terminal.

   ```sh
   bash scripts/vps/agent-admin rotate NAME TOKEN_ID active
   ```

3. If the command reports that the status changed, it issued no bearer. List
   again and review the new state before acting. Leave an intervening replacement
   or revocation in place unless you explicitly intend to supersede it. To
   deliberately reactivate a reported revoked credential, use its listed token
   ID with `revoked` in place of `active`.
