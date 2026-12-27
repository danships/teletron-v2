# Teletron PR previews

Trusted same-repository PRs targeting `main` get a public browser renderer
with a seeded clock at `https://teletron-pr-<PR>.preview.dbgdan.com`. It runs
the hub, paired display node and browser renderer in one process. The preview
entry point gives SuperSave's `better-sqlite3` driver a SQLite file in a private
temporary directory. It pairs a synthetic display and assigns the clock
through the running hub's node and scene operations. The preview supplies its
own configuration independently of the host's hub, database and provider settings.

The renderer listens on `0.0.0.0:8081`. The hub listens on container loopback
with MCP disabled. Both listeners reject `/mcp`. The host publishes the
renderer through Traefik over `preview-net` without any published host ports.
Replacement removes the old container and starts with a new SQLite database
and display cache in the container filesystem. Shutdown and startup error
handling close the services and remove both files. The update can briefly interrupt
the preview. Closing the PR removes its route and the URL returns `404`, even
if the PR has been retargeted to a different base branch.

## Deployment

Caddy already terminates HTTPS for `*.preview.dbgdan.com` and forwards to
Traefik at `127.0.0.1:8888`. The host uses the shared Docker daemon and
external Docker network `preview-net`. The owner manages the following paths
under `/srv/http/webapps/preview.dbgdan.com`.

- `scripts/teletron-host.sh`
- `scripts/teletron-ssh-dispatch.sh`
- `scripts/teletron/compose.yaml`

Keep the existing host scripts, Thoth configuration and `shared.env` in
place. The deploy job transfers only the application image to the host. A
pull request can change what runs inside its container, so previews are
restricted to trusted contributors in the same repository.

The workflow must be present on `main`. Its read-only build job checks out
and smoke-tests the exact PR head and tags it
`teletron-preview:pr-<PR>-<40-character-head-SHA>`. The credentialed job
serializes operations per PR and checks the current PR state and head before
applying the event. It streams `docker image save` output into non-interactive
SSH for `deploy <PR> <SHA>` and calls `teardown <PR>` on closure. Traefik
adds `X-Teletron-Preview-Revision`. Before posting success, the job verifies
HTTPS, the expected revision, the public browser assets and the clock over
the renderer's SSE stream. Teardown success requires public HTTPS to return
`404`.

## SSH setup

1. Confirm the dedicated SSH account and the actual endpoint reachable from
   GitHub-hosted runners on port 22 with the host owner. Obtain the SSH
   server's public host key and verify its SHA256 fingerprint at the trusted
   host console. Build the `known_hosts` line using the same address the
   runner connects to. The public HTTPS hostname does not establish SSH
   identity.
2. The host owner installs the deployment public key in the confirmed
   account's `authorized_keys` with this prefix and confirms SSH access.

   ```text
   restrict,command="/srv/http/webapps/preview.dbgdan.com/scripts/teletron-ssh-dispatch.sh"
   ```

3. Keep the GitHub Actions environment `teletron-preview` on **Selected
   branches and tags** with a single **Branch** rule for `main`. Configure
   the following at environment scope.

   | Name                              | Value                                                  |
   | --------------------------------- | ------------------------------------------------------ |
   | `TELETRON_PREVIEW_VM_HOST`        | Owner-confirmed SSH hostname or IP                     |
   | `TELETRON_PREVIEW_VM_USER`        | Confirmed dedicated SSH account                        |
   | `TELETRON_PREVIEW_VM_KNOWN_HOSTS` | Verified OpenSSH host key line for that address        |
   | `TELETRON_PREVIEW_VM_SSH_KEY`     | Environment secret containing the matching private key |

   Upload the private key directly from a trusted workstation as an
   environment secret. Keep it out of the host, chat, source and logs.

   ```sh
   gh secret set TELETRON_PREVIEW_VM_SSH_KEY --repo danships/teletron-v2 \
     --env teletron-preview < path/to/private-key
   ```

## Verification

```sh
docker build -f Dockerfile.preview -t teletron-preview:smoke .
bash scripts/preview/smoke.sh
```

The smoke check verifies the fresh image omits retired entry points,
startup with conflicting hub settings, seeded SQLite
tables, rejection of `/mcp` on both listeners, cleanup on SIGTERM and startup
failure, and rejection of SQLite by the production entry point. It also
replaces the preview container and compares the display addresses received
over SSE at `/events` to verify a fresh identity. HTTP requests verify the
renderer page and its assets.

Before the live test, the repository owner must verify that an applicable
GitHub Actions event policy explicitly permits `pull_request_target` for the
Teletron preview workflow. The `main` branch rule only controls which workflow
refs can use the `teletron-preview` environment. GitHub checks event permission
separately. See [GitHub's default event policy](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target).

Once the event policy is verified, `main` has the workflow, and the host owner
has confirmed SSH, open a disposable same-repository PR and verify the HTTPS
page and advancing clock.
Record the revision header and display address from the SSE state. Push
another commit and verify the same URL with the new revision header and a
fresh display address. Retarget the PR to another base branch, then close it
and confirm the URL returns `404` and the preview comment says it was removed.
Check an existing Thoth preview before and after the lifecycle.
