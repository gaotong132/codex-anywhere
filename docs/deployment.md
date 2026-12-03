# Deployment

English | [简体中文](deployment.zh-CN.md)

Documentation for **v0.4.5 (2026-10-22)** · [Release and upgrade](release-0.4.5.md) · [Documentation index](README.md)

Codex Anywhere uses a small Linux relay as the meeting point for a browser and one or more Codex connector
nodes. Codex, projects, attachments, and generated files remain on the selected node. Every connector makes
an outbound connection only, so a personal computer needs neither a public IP nor a home-network inbound
rule. The relay host can also run a headless connector for 7×24 work.

`http://127.0.0.1:3300` is a same-computer test endpoint, not a practical phone deployment.

## The easiest route: let Codex handle deployment

You already use Codex; you do not need a second job copying commands into terminals. Give it this guide
and temporary access to your ECS, and ask it to inspect the environment, install dependencies, configure
the endpoint, and verify the result. The manual steps below serve as its instructions and your reference.

Have these three things ready:

- **Server access:** the ECS address, SSH port, login user, and a temporary SSH account or private-key file
  path. Temporary cloud-console/API credentials do not necessarily provide SSH access; describe their scope.
- **An entry point:** your domain or existing VPN/secure tunnel. Public HTTPS/WSS setup also needs access
  to update the domain's DNS records.
- **Execution hosts:** the computer where Codex is installed and signed in, and whether the ECS should
  also run a 7×24 headless connector.

Keep credentials in a private local file that Codex can read and provide only its path. Do not paste the
secret into chat or commit it to the repository. Replace the brackets in this prompt and hand it over:

```text
Please deploy codex-anywhere using docs/deployment.md, including the fresh-ECS appendix.
Repository: https://github.com/gaotong132/codex-anywhere
ECS: [address], SSH port: [22], user: [username].
Temporary SSH credential file: [local path].
Domain or existing endpoint: [domain / VPN / secure tunnel details].
Codex computer: [OS and location]; also run a headless connector on the ECS: [yes / no].

Inspect the OS and existing services, save necessary backups, then install dependencies, deploy the relay,
and configure HTTPS/WSS and the computer's connector. Preserve existing workloads, network configuration,
and device identities. Install the ECS headless connector only if I selected yes.
Carry out routine steps yourself instead of returning a list of commands for me to run. Pause when I
need to sign in, complete verification, or provide missing access.
Do not print or commit credentials. Report the deployed version, URL, health checks, connector status,
and first-time pairing steps. List temporary deployment access to revoke afterward, while retaining
the credentials and identities needed to run the services.
```

The amount Codex can automate depends on the available permissions and network access. If DNS, sign-in,
or initial pairing needs your involvement, ask for the specific step. Using Codex remotely should not
require retraining as a full-time system administrator.

## Requirements

For a newly purchased ECS without a public endpoint, follow the [fresh-ECS appendix](#appendix-deploy-on-a-new-ecs) at the end of this guide.

- Reachable Linux ECS/VPS: Git, Docker Engine, Docker Compose v2. Add Node.js 22.12+ and an authenticated
  Codex CLI when this host should also be an execution node.
- Windows Codex computer: Codex Desktop/CLI, Node.js 22.12+, Git, PowerShell.
- Browser-reachable entry: WSS is recommended across public or untrusted networks. A domain, TLS
  certificate, and reverse proxy are optional; a private VPN or secure tunnel is also suitable.

No database, Redis, object storage, or public inbound port on the Windows computer is required.

All nodes should use the same checked commit or release tag. A Relay-only host needs no host Node.js;
Docker installs build dependencies inside its image. The SSH account needs the necessary Docker/Nginx/systemd
permissions, and the host needs space for builds and rollback backups.

## 1. Start the relay

On the ECS/VPS:

```bash
git clone https://github.com/gaotong132/codex-anywhere.git
cd codex-anywhere
./scripts/relay.sh setup
```

`setup` creates a mode-0600 `.env` with a random connector-only secret, builds the image, starts the
container, and waits for health. The reference Compose service publishes only
`127.0.0.1:3300`; keep port 3300 closed to the public internet.

Choose an entry that fits your network:

| Network | Recommended entry |
| --- | --- |
| Public internet | Maintained HTTPS/WSS reverse proxy to `127.0.0.1:3300` |
| Your enrolled devices only | Private VPN or secure tunnel terminating at the relay |
| Same host development | Direct HTTP/WS on `127.0.0.1:3300` |

[`deploy/nginx-example.conf`](../deploy/nginx-example.conf) is only a reference. Existing ingress,
certificate, VPN, or tunnel tooling is fine. A reverse proxy must support WebSocket upgrade and overwrite
forwarded client-address headers. Adding a third-party ingress also adds it to the trust boundary.

## 2A. Install a Windows/Desktop connector

On the computer running Codex:

This section connects to an already signed-in, running Codex Desktop under the same Windows user. CLI-only
installation does not provide Desktop delivery. Keep that computer awake, signed in and online. Install Node.js
22.12+ and Git, then verify `node --version`, `npm.cmd --version` and `git --version` in a new PowerShell window.
In Desktop mode, each new app-server process uses the CLI bundled with the current user's registered Codex Desktop package when available. Older installations fall back to the managed CLI cache and then `PATH`. Set `CODEX_BIN` to a custom executable path outside that cache to pin it.

```powershell
git clone https://github.com/gaotong132/codex-anywhere.git
cd codex-anywhere
npm ci
```

Read the connector secret on the ECS with `./scripts/relay.sh token`, transfer it privately, and install:

```powershell
$connectorToken = Read-Host 'Connector token' -AsSecureString
.\scripts\install-connector.ps1 `
  -ConnectorToken $connectorToken `
  -BridgeUrl 'wss://codex.example.com/ws'
```

Use the actual `ws://` or `wss://` endpoint. Windows protects the connector secret and device private key
with current-user DPAPI, stores configuration in `%USERPROFILE%\.codex-anywhere`, and keeps one connector
alive through a current-user background task. If Task Scheduler is unavailable, installation falls back
to a login shortcut.

New sessions have no default workspace: choose a project in the Web UI. `-AllowedRoots` is optional and
defaults to the connector checkout; specify additional roots only when those directories should be
selectable for new sessions; text and linked raster previews need no additional roots. `-AllowAnyFileDownload`, `-EnableNetworkAccess`, and `-AllowFullAccess` are
explicit opt-ins.

Markdown, SVG, source-code, config, and text previews accept any readable absolute path, with type, UTF-8 and 2 MiB limits. Linked raster previews also accept readable absolute paths, validating JPEG/PNG/WebP content, a 32 MiB original limit and a 512 KiB preview limit. Enabling
`-AllowAnyFileDownload` permits a confirmed download outside those roots; it does not silently expand
preview access. Re-run the installer with the complete intended `-AllowedRoots` list when another project
tree should be available in the Web UI.

Markdown file previews preserve single line breaks and recognize compact headings such as `###1.` or `###Chapter`. Standard headings, tables, lists and emphasis still render normally; escaped text and code stay literal. This reading layout applies only to file previews and does not rewrite the original file or change conversation Markdown.

Use a stable, recognizable route when installing more than one connector:

```powershell
.\scripts\install-connector.ps1 `
  -DeviceLabel 'Work PC' `
  -AllowedRoots 'D:\project'
```

## 2B. Install a 7×24 Linux/ECS connector

The Linux connector runs in `headless` mode: it owns both new and resumed sessions through Codex
app-server and never depends on Codex Desktop. Install Node.js 22.12+ and Codex CLI, then sign in as the
actual service account; do not assume the distribution's Node version is recent enough:

```bash
node --version
npm --version
npm install -g @openai/codex
codex --version
codex login --device-auth
codex login status
```

Device-code login must be enabled for the account/workspace. Complete verification in your own browser;
otherwise follow the [official headless login instructions](https://developers.openai.com/codex/auth/#login-on-headless-devices).
Codex login credentials are distinct from the Relay connector secret. Verify Codex works as the intended service account.

When the connector runs on the same host and checkout as the relay, the installer reuses the relay's
connector token without printing it. Choose a dedicated workspace root instead of exposing the whole
home directory:

```bash
# Continuing the appendix's root shell; Codex must also be signed in as root.
mkdir -p /root/codex-workspaces
./scripts/install-linux-connector.sh \
  --user root \
  --label 'ECS · 7×24' \
  --allowed-root /root/codex-workspaces \
  --enable-network
```

For a normal service account, pass `--user <account>` and use a checkout/workspace that account can read
and write, rather than `/root`. The installer defaults to `SUDO_USER`; signing in as root does not sign in
that other account. Ensure Node/npm/Codex executables are accessible to both the installer and service;
systemd does not source interactive shell or nvm startup files.

`--enable-network` is optional; use it only when Codex on that node should be allowed to request network
access. The installer writes a mode-0600 environment file under `/etc/codex-anywhere`, stores the connector
device identity under the service user's `~/.codex-anywhere`, installs a hardened systemd service, and
starts it. For a different relay host, provide `BRIDGE_CONNECTOR_TOKEN` privately in the installer process
environment and set `--bridge-url wss://codex.example.com/ws`.

Use `--allow-full-access` separately if that node should offer full access. The installer runs `npm ci`
and the Node build, but does not install Node/Codex or log in. Re-running it rewrites the Linux environment
file: supply the full route, roots and permission options again instead of assuming omitted options persist.

Inspect the service without exposing its environment file:

```bash
systemctl status codex-anywhere-connector --no-pager
journalctl -u codex-anywhere-connector -n 50 --no-pager
```

## 3. Approve the connector and pair a browser

After each connector attempts its first connection, return to the relay host. Run `approve` once for every
new connector route, then pair the browser:

```bash
./scripts/relay.sh approve
./scripts/relay.sh pair https://codex.example.com
```

`approve` shows pending endpoints and asks before trusting the selected connector. A second connector is
never trusted automatically. `pair` prints a
ten-minute, single-use browser link and QR code. Replace the example address with the real Web URL.

A camera is optional: open or paste the link, or upload a QR screenshot on the pairing page. QR decoding
stays in the browser. After pairing, that browser profile reconnects with its own approved device key;
there is no shared browser token or recovery login.

Opening a link automatically fills and opens the pairing form; click **Pair** to connect. Opening another
link in the same tab replaces the draft. An attempt can be cancelled without closing the page and ends
after 15 seconds if authentication does not complete. Invalid, used, or expired codes leave an editable
form with an error; correct the code or generate a new link and retry. Failed pairing does not retry
automatically. Refreshing before success discards the in-memory code; reopen or paste the link.

## 4. Verify

Desktop versions that remove the owner/follower IPC can use their advertised `send_message_to_thread`
app tool for text and file-link input. The connector checks its schema before use, binds caller and
destination to the same selected local task, serializes input, and verifies the acknowledged task ID.
This route is selected before input dispatch; a timeout or uncertain send is never retried through
another transport. Desktop may retain its source-context wrapper for app-tool input.

Messaging, native images and interactive controls are separate capabilities. When the owner/follower
control interface is absent, the model picker negotiates the public send tool's model/thinking fields
and advertised effort enum. Explicit per-chat choices apply to subsequent Web messages delivered by
Desktop and survive connector restarts. “Follow computer” clears the override; simply reading
a chat never creates one. These preferences are stored separately from historical app-server settings
in `<connector-model-settings-path>.desktop-messages.json` (or `BRIDGE_DESKTOP_MESSAGE_MODEL_SETTINGS_FILE`).
Saving does not update or resume a native thread. Fast remains computer-managed on this route. The
picker labels a Fast tier found in recent saved settings as historical.
An existing chat with no saved model (for example, before its first turn) still offers explicit
selection; unknown values are never replaced by an invented default.
If those model fields are absent, saved values remain read-only with a Desktop action.
Permissions, remote stop, approvals and editing remain unavailable; do not infer control support from an
online message route. Status reads request metadata only when the host advertises that option, so a
very large turn cannot prevent reading its status. Older supported owner/follower hosts keep their
existing native input and controls.

When the Connector still owns a first turn, it handles follow-ups even after a browser reconnect
and stops only the requested turn. Approval decisions stay with the server that issued the request.
Run details can open the selected chat in Desktop if the navigation tool is available.
An edited Connector-owned turn can replace the rollout file. History follows the file returned
by Codex so a refresh displays the replacement message and its reply.

The Windows Desktop build 26.1117.4957.0 starts its own app-server over stdio. Its local app tools
expose model and effort on message delivery, with no equivalent operations for changing permissions
or Fast, stopping a turn, answering an execution approval, or editing history. A second app-server
refuses to resume an idle chat while Desktop still owns its writer. In a disposable cold chat the
second server could write a Fast tier, but resuming changed the sandbox. Even with an explicit
matching resume configuration, the Desktop takeover applied a different sandbox. The managed
daemon is a separate endpoint and does not attach to this Desktop process. For full controls on a
separate Connector-owned workload, use the headless mode. For reviewing actions on the existing
Desktop-controlled chat from a phone, use the official paired mobile client. [App Server](https://developers.openai.com/codex/app-server/) · [Remote connections](https://learn.chatgpt.com/docs/remote-connections)

Desktop permission snapshots are read-only even when the chat uses a worktree or folder outside the
connector's execution roots. Missing current metadata is labelled unknown and offers the Desktop
action. Neither this display path nor its snapshot token authorizes a cold writer outside those roots.

Conversation history reads bounded pages from the local rollout whenever it is available, including
process messages within a single long-running turn. Scroll up or use **Load older messages** to cross
the live tail's byte window. Refreshing or reconnecting must preserve that older-history cursor.
Inputs, process messages and final replies retain their complete text; raw reasoning and tool output
are excluded. If the local file is unavailable, the connector falls back to app-server summaries,
which may omit process details.

```bash
./scripts/relay.sh status
```

Open an existing session from the phone and send a harmless message. Confirm that the browser and Codex
receive the update. If the conversation contains local links, click one Markdown file and one common
source file: each should open a bounded preview, the source file should use syntax color when supported,
and both previews should retain a Download button. If a completed reply reports file changes, tap the
totals, confirm that the bounded diff belongs to that turn, and toggle line wrapping once. When Codex
reports context accounting, confirm that the top-right activity ring shows usage and reveals exact token
details on hover or tap; a session that has compacted should keep a compaction marker in its timeline.
For Desktop-owned turns, the in-progress compaction indicator uses bounded local HTTP or WebSocket
trace spans matched to the exact task and turn. It clears when normal generation resumes or completion
is recorded, and a later compaction starts a new timer. Missing or incompatible local logs may prevent
this best-effort indicator from appearing; token usage alone is never treated as proof of compaction.
When testing message delivery, let history synchronization and the send response arrive in either order:
one submission should remain one bubble across later polls and reconnects. A late receipt must preserve
the persisted message timestamp; deliberately repeated inputs and different image attachments remain distinct.
Select two screenshots at once in a new task, send them, and refresh. Both previews should appear in order in one message and open individually. In an existing task, paste two more screenshots, remove one before sending, and confirm that only the remaining image is delivered.
Desktop's automatically supplied in-app browser context is hidden from user message bubbles, including
its `external_browser_tabs` wrapper. Text following a recognized context block remains visible;
quoted examples, assistant text and incomplete or unknown context formats are preserved.
Standalone Desktop `AGENTS.md` instructions appear as a compact, initially collapsed card with the document title and section count. Expand it to read Markdown in a bounded scroll area; Copy instructions copies the body without wrapper tags. Both global and project-scoped formats are retained in history. Quoted examples and accompanying user prose remain ordinary messages.
For a long session, browse upward once and confirm that the older-history indicator appears, the current
reading position does not jump, and a failed request offers retry. For a connector-owned test run, open
the running-status strip and verify that Stop interrupts only that run. Repeat with an isolated Desktop turn: Web must use its confirmed turn ID. Active goals still require Desktop stop, since stopping one turn does not pause a goal.
With at most two online environments, the sidebar shows direct buttons with separate selection and online states, regardless of the total registered count. Additional offline devices remain in an expandable section; selecting an offline device or losing the current connection reveals its selected button without switching environments. Inventories of one or two devices keep both buttons visible even when offline. More than two online environments use the full selector. Switching keeps the drawer open until a session is chosen, restores the last session for that environment, and clears attachment drafts to avoid sending files to the wrong node.

When multiple connectors are approved, open the sidebar, switch execution environments, and confirm that
the top-bar badge, session list, remembered workspace, and online state change together. Start one harmless
session on each node and confirm that returning to the other node never mixes their history or files. Also
verify that the public URL uses the intended transport and that `ECS-IP:3300` is unreachable externally.

Desktop session project labels follow the local Desktop project's ID and configured name, independently of the execution directory. Moving a chat, renaming a project or using a worktree updates the sidebar through the existing metadata refresh. Until Desktop metadata is available, the label shows Project pending; an explicitly unassigned chat shows No project. Headless connectors retain working-directory labels. These display labels never change the session's working directory or execution permissions.

## Operate and update

Keep production source identical to a committed revision. Review and commit feature patches before deployment. Keep machine-only `AGENTS.md` in `.git/info/exclude`, secrets in ignored `.env` or external service configuration, and backups outside the repository. Before and after deployment, require an empty `git status --porcelain` and record the commit and image ID. Reconcile a dirty checkout instead of silently overlaying a release.

The ECS connector supports concurrent sessions. Switching sessions allows an independent send; Stop and approvals
apply only to the selected task. Each session has one active turn, and text sent during it is steering input.
Wait for all sessions to become idle before upgrading or restarting the connector.

For the tagged release, follow the [v0.4.5 upgrade procedure](release-0.4.5.md#upgrade).
The `update` helper tracks `main`; it does not pin a tag or wait for all business tasks to become idle.
Save the previous commit, image and private state first, schedule an idle window, and verify each Connector after restart.



Run these commands in the ECS checkout:

| Command | Purpose |
| --- | --- |
| `./scripts/relay.sh status` | Show containers and verify relay health |
| `./scripts/relay.sh token` | Print the connector-only secret for private transfer |
| `./scripts/relay.sh pending` | List endpoints awaiting approval |
| `./scripts/relay.sh approve` | Review and approve a pending endpoint |
| `./scripts/relay.sh pair <public-url>` | Create a single-use browser pairing link |
| `./scripts/relay.sh devices` | List approved endpoints, status, connection counts, and last connected/seen times |
| `./scripts/relay.sh devices --json` | Output device and activity records as JSON for scripts |
| `./scripts/relay.sh revoke` | Revoke an approved endpoint |
| `./scripts/relay.sh update` | Fast-forward `main`, rebuild, restart, verify, and restart an enabled same-host headless connector |

Devices are sorted by approval time, newest first, using the same selection numbers as `revoke`. Multiple
connections from one device are aggregated. Online and last seen reflect WebSocket connections and
heartbeats, not user interaction. Text timestamps use UTC; JSON timestamps use Unix milliseconds.
History starts after upgrading; unobserved timestamps are "not recorded" (`null` in JSON), never inferred
from approval time.

The Relay alone writes a private `devices.json.activity.json` beside the device registry every five seconds
and on authentication/disconnection. A running snapshot older than 15 seconds reports unknown status
(`null` connections in JSON). Clean shutdown reports offline; restart retains history and resets counts.
The snapshot has no public endpoint and does not change pairing identities or automatically revoke devices.

Keep relay and connector checkouts on the same revision. `relay.sh update` restarts the enabled same-host
service but does not run host `npm ci` or update another checkout. Inspect the service's `WorkingDirectory`
and `User`, update that checkout/dependencies as the service account, then let the launcher rebuild Node output.
Other Connector hosts must be updated separately. Fully refresh browser tabs left open
during a coordinated upgrade; a loaded tab keeps running its previous JavaScript until refreshed, and
the strict protocol does not support mixed versions.

### Windows Connector restart

The launcher skips an already running Connector; re-running the installer is not a forced restart.
The following restart assumes dependencies are already installed. If the lockfile changed, first stop this
installation's scheduled watchdog (or login-started watchdog) and Connector after its work is idle, then run
`npm.cmd ci` and rebuild before starting the installer. Otherwise Windows may lock loaded native modules
(for example Sharp), and the watchdog may restart the old process during installation.
For a build/restart with unchanged dependencies, run from its checkout and stop only its exact Node entry point:

```powershell
git pull --ff-only origin main
if ($LASTEXITCODE -ne 0) { throw 'Git update failed' }
npm.cmd run build:node
if ($LASTEXITCODE -ne 0) { throw 'Connector build failed' }
$connectorEntry = Join-Path (Get-Location).Path 'build\connector\index.js'
$entryPattern = '(?i)(?:^|[\s"])' + [regex]::Escape($connectorEntry) + '(?=[\s"]|$)'
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object { $_.CommandLine -match $entryPattern } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction Stop }
.\scripts\install-connector.ps1
```

When pinning a release, replace the first step with that tag's fetch/checkout. Preserve Windows configuration
and DPAPI identity. Check `relay.sh devices` afterward; startup errors are in
`%USERPROFILE%\.codex-anywhere\last-start-error.log`. Do not stop Codex Desktop.

Web messages for existing Windows sessions use Desktop's `codex-ipc` native input channel and the instance that owns the thread. Idle input starts a turn; running input steers the existing turn. Desktop permissions, working directory and thread settings are inherited. Web model, reasoning and Fast updates use the native owner with a conditional update and read-back verification; sending never replays stale Connector model overrides. Messages are normal user input, no longer `send_message_to_thread` delegations. Existing history is not rewritten.

Selecting or refreshing a Web conversation never opens or switches the current Desktop page. Model reads prefer the native owner's live settings. For unloaded threads or unavailable live settings, `thread/read` with `includeTurns: false` returns the last saved model and reasoning effort, displayed read-only with a source tooltip. This path does not infer defaults, load full history, or add polling or caching; unknown Fast settings remain unknown. Native state updates restore the live display.

A cold thread is opened in Desktop first, which may change the selected desktop chat. This integration uses an internal owner/follower protocol, verified with client 26.1013.4894.0, rather than a stable public API. Incompatible protocols or unavailable owners fail explicitly, without creating a second writer or falling back to delegation. Desktop's gated experimental user-message admission feature is not enabled by this bridge.

If Web reports that native input is not ready, open the target thread in Desktop under the same Windows user, then update and actually restart the Windows Connector. Updating ECS alone cannot replace the old PC process. Pairing is preserved. Metadata operations (read, rename, archive and navigate) still discover `codex-app-tools-*`, with capability-checked compatibility for legacy `codex-browser-use-*` hosts.

Concurrent connection/initialization requests are shared; one timeout does not close other in-flight requests. Requests and ordinary responses are bounded at 8 MiB; the separate follower-state connection accepts snapshots up to 32 MiB for long conversations. Larger frames are rejected before allocating their bodies. Requests are bound to the target thread and owner, and the Connector never advertises ownership. `connector.status` exposes `desktopOnline` / `desktopTools` for app tools and `desktopInputOnline` for native input initialization; these do not imply every thread is loaded and are separate from app-server `codexOnline`.

The follower-state reader validates the control fields it consumes, independently of the broadcast version number. Added fields and compatible version changes work automatically; patches must keep the snapshot's version, owner and revision sequence. Invalid control fields invalidate cached settings and report an incompatible state format. Request versions remain pinned and Desktop still validates every mutation. This was verified with client 26.1111.2228.0 and regression fixtures for older and future compatible broadcast versions.

After native state recovers, Web retries a failed permission read once. A model catalog arriving after its matching native settings enables the selector immediately, without waiting for the next status poll. Read-only model settings and failed permission reads provide explicit retry controls. Unknown or mismatched state remains read-only; edits still require the existing native checks and confirmation.

A warning that a message may have arrived means the submission outcome is uncertain. Web reloads the conversation and preserves the draft; it never resends automatically or switches channels. Only the owner's explicit precondition error that the active turn already ended permits trying a new turn. Check history and replies before retrying.

### Backup and recovery

| Preserve | Location or evidence |
| --- | --- |
| Code/image/project | `git rev-parse HEAD`, image ID of `docker compose ps -q bridge`, an image export via `docker image save`, and the actual Compose project name |
| Relay private state | `.env`, actual Compose configuration and `/data` in the `bridge-state` volume, including registry/activity records |
| Linux Connector | `/etc/codex-anywhere/connector.env`, systemd unit, service user's `~/.codex-anywhere`, Codex configuration/authentication/sessions |
| Windows Connector | Current user's `%USERPROFILE%\.codex-anywhere`; DPAPI files cannot simply be moved to a different user/computer |
| Ingress and business files | Nginx configuration, certificates/renewal, each node's workspaces, attachments and generated files |

Take consistent private backups while tasks and registrations are idle; retain a protected off-host copy.
If validation fails, restore matching code/dependencies/image, restart and repeat acceptance checks. Do not overwrite
legitimate new registrations or revocations with an old registry. Never use `docker compose down -v`, empty `/data`,
or recreate identities to repair an upgrade. `relay.sh update` does not implement backups, idle checks or automatic rollback.

After validation, inspect all containers and concurrent builds before removing exact old project image references.
Keep the current and previous deployment plus needed base/container images; do not prune shared caches or volumes.

## Troubleshoot

| Symptom | Check |
| --- | --- |
| Windows remains offline | Check the same user's running Desktop, awake computer, Connector approval and `last-start-error.log`; a scheduled task alone does not prove connectivity |
| Desktop permission choices are unavailable | Updated connectors use the native Desktop owner to read and change the current chat’s permissions while idle. Running tasks and pending requests cannot change modes. Full access requires `CODEX_ALLOW_FULL_ACCESS=1`; unknown configurations show Custom permissions. If the owner is unavailable, open that chat on Desktop and retry. Refresh permissions after a concurrent change. |
| Linux reports no login or executable | Check systemd `User`, `HOME`, executable paths and that account's `codex login status` |
| Browser storage was cleared | Generate a new pairing link for that profile and revoke the retired device if appropriate; do not reset the whole registry |
| HTML still shows source or relative images are missing | Refresh Web, update the Connector and check that the image paths resolve to readable JPEG/PNG/WebP files |
| Generated images are missing | Update and restart the selected Connector, refresh Web and check the original files under the Codex generated-images directory; updating Relay alone cannot fix node-side history parsing |
| Linked image preview says the folder is not allowed | Update and restart the selected Connector when idle; current linked-image previews do not require `-AllowedRoots`. A missing-image message instead means the original file must exist and be readable on that device. |
| Docker exits with a package.json permission error | Rebuild from v0.4.3; the Dockerfile sets readable package metadata for the non-root runtime. Do not make private configuration public or run the service as root to bypass it |
| Container health still says starting | The reference health check runs every 30 seconds with a 10-second start period; inspect container state/logs and allow for the first probe before declaring failure |
| A supported code link still downloads immediately | Update both checkouts, restart the connector, then fully refresh or reopen the browser tab |
| The preview opens but reports failure | For text previews, confirm a regular UTF-8 file no larger than 2 MiB, an allowed filename/type and OS read access; linked raster previews require readable JPEG/PNG/WebP originals no larger than 32 MiB |
| Code is readable but has no syntax color | The recognized language is not in the lazy highlighter subset or the file exceeds the 512 KiB highlighting limit; plain escaped text is expected |
| A binary, `.env`, certificate, or key file downloads instead | Sensitive, binary, and unrecognized formats intentionally never receive inline text preview |
| The context ring is empty | Update both checkouts and fully refresh the browser; the selected session must also contain token accounting reported by Codex |
| Older history does not load | Scroll away from the latest edge and continue upward; automatic paging is intentionally disabled until the user starts browsing older content. Use the visible retry control after a request failure |
| The session list opens before a running Desktop badge appears | This is expected: app-server sessions return immediately and Desktop activity is merged asynchronously on a later poll |
| Mobile input appears to come from an unrelated task, or task identity validation blocks delivery | Stop sending, update and restart the Windows connector too (not just ECS), and review affected history. Native caller and destination must be the same task; never work around a failure by borrowing another task |
| Stop is unavailable for a running task | Web stops a connector-owned turn or a confirmed Desktop turn. Unknown state, incompatible protocols and active goals require handling on the computer |
| An expected environment is missing | Confirm its systemd/Windows connector is running and approved, then wait for relay presence to refresh |
| A Linux session cannot continue after its first turn | Confirm `CODEX_CONNECTOR_MODE=headless`, update the checkout, and restart the systemd service |

Preview access and download access are separate. `-AllowAnyFileDownload` affects only the confirmed
download path. Text and linked raster previews already accept readable absolute paths without workspace-root checks.

## Multiple devices and custom names

Windows and Linux installers generate and persist a unique ID for new devices and retain it on reinstall. Existing `personal-pc` and `ecs` routes keep working without re-pairing. Install and approve each new machine separately; do not clone identity files, DPAPI files or private configurations. Manual Connector launches should explicitly configure an independent `BRIDGE_DEVICE_ID`.

Use the edit button beside Execution environment in the Web sidebar to rename the selected device (up to 80 characters). The relay stores names and synchronizes them across approved browsers, including offline devices. Names may repeat; dropdown options also show route IDs. Renaming leaves routing, identity, sessions and pairing intact. Once registered, the relay name takes precedence over installer labels.

Operators can also run:

```sh
./scripts/relay.sh devices
./scripts/relay.sh rename personal-pc "Work PC"
```

The same identity can reconnect and replace its old socket. Another identity cannot be approved on an occupied route, and approved identities cannot switch routes. For `device_route_conflict` or `device_route_mismatch`, inspect configuration and registrations, choose a separate ID for the new device and request approval again. Do not revoke a needed existing machine to make room. Legacy duplicate routes require an operator to retain the correct identity and revoke conflicting records.

The inventory includes every approved connector, including offline nodes, without the former 24-device truncation. More than two online nodes use a dropdown; otherwise online nodes have direct buttons and additional offline nodes remain in an expandable section. Revocation updates the list on the next presence broadcast.

## Supported configuration

Relay `.env`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `BRIDGE_CONNECTOR_TOKEN` | generated by `relay.sh setup` | Secret accepted only from connectors; minimum 32 characters |
| `BRIDGE_SESSION_MAX_AGE_MS` | `3600000` | Authenticated socket lifetime before reauthentication |
| `BRIDGE_TRUST_PROXY` | `1` in reference Compose | Trust client addresses only from a header-overwriting local proxy; use `0` without one |
| `CODEX_UI_LANGUAGE` | `zh-CN` | Web and device-admin language: `zh-CN` or `en` |

Connector installer options:

| Option | Default | Purpose |
| --- | --- | --- |
| `-BridgeUrl` | `ws://127.0.0.1:3300/ws` | Relay WebSocket endpoint |
| `-DeviceId` / `--device-id` | Unique generated ID on first install; reused on reinstall | Stable route separate from its display name; do not reuse across machines |
| `-DeviceLabel` / `--label` | Hostname on first install; reused on reinstall | Initial registration name; rename later through Web or the relay |
| `-AllowedRoots` | connector checkout | Local roots for new sessions and normal downloads; does not restrict text or linked raster previews |
| `-AllowAnyFileDownload` | off | Allow confirmed downloads outside configured roots; does not change preview policy |
| `-EnableNetworkAccess` | off | Allow connector-owned Codex turns to request network access |
| `-AllowFullAccess` / `--allow-full-access` | off | Let approved Web clients remove Codex approval and sandbox restrictions on this node |

Connector runtime environment:

| Variable | Default | Purpose |
| --- | --- | --- |
| `BRIDGE_DEVICE_LABEL` | device id | Initial connector label; approved display names are stored on the relay |
| `CODEX_CONNECTOR_MODE` | `desktop` on Windows, `headless` elsewhere | Preserve Desktop ownership or let a headless app-server own resumed sessions |
| `CODEX_ALLOW_FULL_ACCESS` | `0` | Server-side gate for the Web full-access permission mode |
| `BRIDGE_DEVICE_IDENTITY_FILE` | installer-managed | Mode-0600 Ed25519 connector identity file on Linux |

Full access is intentionally separate from `-AllowedRoots`: those roots still bound new-session directories and ordinary
downloads, but Codex itself is unsandboxed and can read or modify any file available to the connector
service account. Enable it only on a dedicated node and only when every approved browser is trusted.

See the [security policy](SECURITY.md) before changing file roots, download scope, ingress, or connector
network or full access.

## Appendix: deploy on a new ECS

This reference uses a fresh **Ubuntu Server 24.04 LTS** ECS with systemd and a dedicated public IPv4
address. Steps reviewed on 2026-09-14. Other distributions need their own repositories and service
configuration. On a server hosting existing websites, merge settings without overwriting those sites.
Replace every occurrence of `codex.example.com` below with your own domain.

### A. Software and services

| Component | Needed? | Purpose / operation |
| --- | --- | --- |
| Git, curl, CA certificates | Required | Fetch source, download dependencies and verify HTTPS |
| Docker Engine, Compose plugin | Required | Build and run Relay; systemd manages Docker |
| Nginx | For this appendix | Listen on 80/443, terminate TLS and proxy HTTP/WebSocket |
| Domain and DNS record | For this appendix | Give clients a stable endpoint and validate domain ownership |
| TLS certificate, Certbot / snapd | For this appendix | Issue and renew certificates; existing trusted certificates can use another manager |
| Node.js 22.12+, authenticated Codex CLI, Connector | Optional | Install on the host only if ECS also executes Codex tasks; Relay runs Node inside Docker |

**WSS is WebSocket over TLS; there is no separate WSS service to install.** The connections are:

```text
Browser ── HTTPS / WSS :443 ──> Nginx ── HTTP / WS 127.0.0.1:3300 ──> Relay
PC Connector ── outbound WSS :443 ──> the same Nginx / Relay
ECS Connector (optional) ── local WS 127.0.0.1:3300 ──> Relay
```

The Web URL is `https://codex.example.com`; remote connectors use `wss://codex.example.com/ws`.
Nginx terminates TLS and forwards plain WS over loopback. The container needs no certificate,
database or Redis service.

### B. Public address, domain and ports

At your DNS provider, create an **A record** for `codex` pointing to the ECS public IPv4 address,
not its private address. Add an AAAA record only after configuring IPv6 listeners, routing and security
groups. Start with direct DNS; check WebSocket support before introducing a CDN.

Check both the cloud security group and the host firewall:

| Inbound TCP port | Source | Purpose |
| --- | --- | --- |
| 22 (or your actual SSH port) | Trusted administrator IPs | SSH administration |
| 80 | Public Internet | HTTP-01 certificate validation and HTTPS redirects |
| 443 | Client networks that need access | HTTPS and WSS share this port |
| 3300 | Never expose publicly | Relay is reachable only through host loopback |

Before enabling a host firewall, allow your actual SSH port and administrator IP; keep the current SSH
connection open while verifying a second connection. Preserve existing rules. Docker-published ports
can bypass UFW, so retain Compose's `127.0.0.1:3300:3300` binding instead of relying only on UFW to
block public port 3300. See [Docker's firewall notes](https://docs.docker.com/engine/install/ubuntu/#firewall-limitations).
The server also needs DNS and outbound access to package sources over HTTPS; an optional Connector
needs access to its Codex service too.

### C. Install base packages and Docker

After connecting over SSH, run the following steps in **root Bash on ECS** (`sudo -i` for a sudo-enabled
administrator). This example uses `/root/codex-anywhere` and does not expose Docker's management API.

```bash
apt-get update
apt-get install -y git curl ca-certificates nginx snapd dnsutils nano
```

Follow “Set up Docker's apt repository” in the [official Docker Ubuntu guide](https://docs.docker.com/engine/install/ubuntu/#install-using-the-apt-repository)
to configure its APT repository, then run:

```bash
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker nginx
docker compose version
docker run --rm hello-world
```

If the cloud image already includes Docker, check its version and Compose plugin before mixing packages
from different sources.

### D. Start Relay and bootstrap HTTP validation

```bash
cd /root
git clone https://github.com/gaotong132/codex-anywhere.git
cd /root/codex-anywhere
./scripts/relay.sh setup
curl --fail --silent --show-error http://127.0.0.1:3300/health
dig +short A codex.example.com
dig +short AAAA codex.example.com
```

The health endpoint must succeed and DNS must point to this ECS. Do not enable the repository's HTTPS
configuration yet: its certificate does not exist. Use `nano /etc/nginx/sites-available/codex-anywhere`
to create this temporary HTTP site first:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name codex.example.com;
    server_tokens off;
    access_log off;
    location / {
        default_type text/plain;
        return 200 "codex-anywhere TLS setup\n";
    }
}
```

```bash
ln -s /etc/nginx/sites-available/codex-anywhere /etc/nginx/sites-enabled/codex-anywhere
nginx -t && systemctl reload nginx
```

Open `http://codex.example.com` from another computer and confirm it shows `codex-anywhere TLS setup`.
A default welcome page means you should check DNS and `server_name`; a timeout calls for checking DNS,
security groups, firewalls and the cloud provider's ingress restrictions. This temporary site does not expose pairing.

### E. Issue the certificate and enable HTTPS / WSS

Use [Certbot's snap installation](https://certbot.eff.org/instructions?os=snap&ws=nginx).
This procedure obtains the certificate with `certonly --nginx`, then installs the project's proxy configuration:

```bash
snap install --classic certbot
/snap/bin/certbot certonly --nginx --cert-name codex.example.com -d codex.example.com
```

Follow the prompts for a contact email and review and accept the terms. After successful issuance,
back up the temporary configuration and install the template:

```bash
cp /etc/nginx/sites-available/codex-anywhere /root/codex-anywhere-http-bootstrap.conf
install -m 644 /root/codex-anywhere/deploy/nginx-example.conf /etc/nginx/sites-available/codex-anywhere
nano /etc/nginx/sites-available/codex-anywhere
```

Replace the example domain in both `server_name` directives and use these certificate paths:

```nginx
ssl_certificate /etc/letsencrypt/live/codex.example.com/fullchain.pem;
ssl_certificate_key /etc/letsencrypt/live/codex.example.com/privkey.pem;
```

Keep the template's exact `/ws` location, HTTP/1.1, `Upgrade` / `Connection` headers and long connection
timeouts. These settings upgrade and proxy WSS connections to Relay; see [Nginx WebSocket proxying](https://nginx.org/en/docs/http/websocket.html).
The template also overwrites client address forwarding headers to work with reference Compose's
`BRIDGE_TRUST_PROXY=1`. Adding a proxy in front of Nginx requires reviewing which proxies and client
address headers to trust.

```bash
nginx -t && systemctl reload nginx
curl --fail --silent --show-error https://codex.example.com/health
```

Do not bypass certificate failures with `curl -k`. If you already have a cloud-provider certificate,
skip Certbot, install its full chain and private key, and arrange renewal plus Nginx reload yourself.
Keep private keys out of Git.

`npm run build` also generates Brotli/gzip variants of Web assets. Relay negotiates these through
`Accept-Encoding`, so a normal proxy can forward already-compressed responses. After an update, check an
actual JavaScript **GET** in the browser Network panel for `Content-Encoding: br` or `gzip` and a complete
response; a successful health check alone does not validate large asset downloads. If Nginx logs a
permission error under `proxy_temp_path`, check that its worker user can access that directory and its
children. Preserve restrictive permissions rather than making the directory world-writable.

### F. Pair clients, verify WSS and optionally add an execution node

Follow “Install a Windows/Desktop connector” above to connect the PC to `wss://codex.example.com/ws`,
then run on ECS:

```bash
cd /root/codex-anywhere
./scripts/relay.sh approve
./scripts/relay.sh pair https://codex.example.com
./scripts/relay.sh devices
```

Give the pairing link only to your own browser. Complete pairing over HTTPS, confirm the execution
environment is online, and send a message in your own test session to check streamed replies.
In browser developer tools, Network → WS should show **101 Switching Protocols** for `/ws`, followed
by ongoing frames. A successful `/health` response alone does not verify WSS upgrades or connector
authentication; ordinary `curl /ws` is not a complete WebSocket test either.

If ECS should also execute tasks, follow “Install a 7×24 Linux/ECS connector” above for Node.js,
Codex CLI authentication and the systemd service; approve it and verify its online status. Skip this
step for a Relay-only host. The browser extension is an experimental extra, not a prerequisite for deployment.

### G. Renewal, routine checks and backups

`certonly` does not install the certificate into Nginx for you. Create a deployment hook to reload
Nginx after successful renewal:

```bash
install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
cat > /etc/letsencrypt/renewal-hooks/deploy/codex-anywhere-nginx.sh <<'EOF'
#!/bin/sh
set -eu
/usr/sbin/nginx -t
/bin/systemctl reload nginx
EOF
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/codex-anywhere-nginx.sh
/snap/bin/certbot renew --dry-run --run-deploy-hooks
systemctl list-timers --all | grep -i certbot
```

Confirm a next execution time is scheduled; the snap installation typically uses
`snap.certbot.renew.timer`. This Nginx HTTP-01 workflow still needs public port 80 during renewal.
If port 80 is unavailable, use automated validation through a supported DNS provider.
See the [Certbot renewal guide](https://eff-certbot.readthedocs.io/en/stable/using.html#renewing-certificates).

Routine checks:

```bash
cd /root/codex-anywhere
./scripts/relay.sh status
./scripts/relay.sh devices
systemctl is-active docker nginx
docker compose logs --tail 100 bridge
tail -n 100 /var/log/nginx/codex-bridge-error.log
/snap/bin/certbot certificates
# Only if the ECS Connector is installed:
systemctl status codex-anywhere-connector.service --no-pager
```

For a public HTTPS timeout, check DNS and ingress ports. For 502, check Relay's local health endpoint.
If the page works but WS fails, check `/ws` upgrade headers, proxy timeouts and connector status.
Before updates, back up the current commit, image, `.env`, the device registry in the Compose data
volume, connector configuration and identity files, Nginx configuration and `/etc/letsencrypt`.
Restrict access to these private backups. Preserve sessions, workspaces and existing network configuration,
and wait for tasks to become idle before restarting services. See “Operate and update” above for application upgrades.

## Recovering a Desktop approval wait (v0.4.3)

When Web shows an approval owned by the computer, use Open on computer and then Refresh status. Web does not approve that request. Status failures retry automatically; unknown state is not treated as resolution.

On current `main`, the compact notice uses a refresh icon (labeled **Refresh status**), **End wait…** to open the confirmation, and **Restore** in the archived notice. The confirmation still explicitly says **Stop waiting and archive**. These shorter labels do not change approval ownership or the recovery flow.

To end the wait instead, confirm Stop waiting and archive. The native client ends the wait and retains the session. Use Restore and open in the notice to continue the same task. This does not run the pending command or delete chat history; browser pages need fresh consent. After dismissing the notice or refreshing the page, restore through Codex Desktop's archived list. Ordinary active turns and unknown states cannot use this entry point for forced cancellation.

Update Web and the PC Connector, and actually restart the Connector. Existing pairing remains valid. Do not disable approval protection or delete the session database to clear the wait.


### Native Desktop controls (2026-10-20)

Native operational state is subscribed only for recently viewed chats (at most four; released after 60 seconds without reads). Owner identity and revision continuity are checked; gaps or disconnects invalidate controls and require a fresh snapshot. Raw snapshots never reach Web. History remains bounded and paginated. Uploaded originals are validated before becoming `localImage` input; arbitrary browser-provided paths are rejected. Supported command/file/permission approvals bind owner, request ID and request contents, verify pending state before acting, and verify removal afterwards. Oversized or unsupported requests stay on Desktop. No permanent approval rule is added. Protocol rejection is distinguished from uncertain delivery; uncertain mutations are never automatically retried.

Desktop permission changes use `thread-follower-update-thread-settings` on the existing owner, never a second app-server writer. They are limited to idle chats, checked against the settings read by Web, and confirmed from native state. They do not replace the environment’s new-chat default. Stop, approval and settings confirmation wait for state events, with at most one fresh-snapshot recovery. Item text patches do not recompute operational summaries; native pushes update approval UI immediately and lower verification polling to 15 seconds.

Acceptance: use an isolated real chat to change reasoning/Fast and restore them, send an image and verify a tool-free visual answer, approve a harmless print command, reject a separate request, and stop a long-running test by its exact turn ID. Verify Web refresh preserves the message and image. Update both the PC Connector and Relay Web assets; no re-pairing is needed.
