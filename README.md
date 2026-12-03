# Codex Anywhere

English | [简体中文](README.zh-CN.md)

Documentation for **v0.4.5 (2026-10-22)** · [Release and upgrade](docs/release-0.4.5.md) · [Documentation index](docs/README.md)

[![CI](https://github.com/gaotong132/codex-anywhere/actions/workflows/ci.yml/badge.svg)](https://github.com/gaotong132/codex-anywhere/actions/workflows/ci.yml)
[![CodeQL](https://github.com/gaotong132/codex-anywhere/actions/workflows/codeql.yml/badge.svg)](https://github.com/gaotong132/codex-anywhere/actions/workflows/codeql.yml)
[![Version](https://img.shields.io/github/v/tag/gaotong132/codex-anywhere?sort=semver)](https://github.com/gaotong132/codex-anywhere/tags)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<p align="center">
  <img src="docs/assets/readme-hero.png" alt="Codex Anywhere lets a mobile browser follow Codex work, preview linked source files, and continue sessions running on your own computer" width="100%">
</p>

Codex Anywhere is a single-user, self-hosted Web bridge for Codex sessions on your own execution nodes.
Follow work from a phone, continue a task, send images, preview linked source files, and bring generated
files back without exposing a personal computer to the public internet. Codex and project files remain on
the selected connector node; a small relay you control provides the remote meeting point.

Codex Anywhere is designed for personal use, with conversations stored on your execution nodes.
It does not provide multi-user hosting, a general remote shell or automatic session forks.

> [!IMPORTANT]
> This is an unofficial community project. It is not affiliated with or endorsed by OpenAI.

## What it does

- **Run sessions concurrently** — different ECS sessions can work at the same time, with independent messages,
  question answers, approvals and stopping. Each session keeps one active turn; text sent during that turn steers it.
- **Switch execution environments** — connect multiple computers and ECS nodes with unique persistent device IDs and editable names.
  Up to two online nodes use direct buttons, even when more devices are registered; additional offline nodes remain accessible in an expandable section. More than two online nodes use a selector. The sidebar stays open until you choose a session. Sessions, unread state,
  recent workspaces, attachments and requests stay scoped to the selected machine.
- **Continue real sessions** — browse, rename and resume existing Codex sessions, or start a task in a local
  project. Archive idle PC sessions from the title bar and restore them in Codex Desktop; history and project files stay intact. Edit and resend sent user messages by reverting their turn and later conversation, keeping original attachments; executed file changes are not undone. Markdown history opens at the latest page and loads older entries as you browse upward, preserving your position.
- **Follow task progress** — see running status, unread updates, progress, plans, tool purpose and elapsed time.
  Completed turns retain action summaries, configuration changes and failure or cancellation reasons; automation reports
  keep their full body while redundant notifications and internal fields stay out of the display.
- **Add instructions during a run** — steer active tasks with text; existing Windows sessions use native Desktop user input without an inter-chat forwarding label
  when supported. Stop connector-owned turns or confirmed Desktop turns from Web; messages are sent directly without a Web queue.
  The existing detail line above the composer briefly confirms delivery after Codex on the selected computer or ECS accepts the message.
  The next activity replaces it; otherwise it disappears after five seconds.
  This confirms receipt, not task completion; the execution node must stay running. Pending or uncertain delivery never shows a success confirmation.
- **Choose models and permissions** — select the model, reasoning effort, fast mode and approval mode, including
  GPT-6 Astra, Max and Ultra when offered by the selected node. Headless nodes support user approval, Codex auto-review
  and explicitly enabled full access; settings and new-task defaults stay scoped to each environment.
  Supported Desktop owners read and update model, reasoning and Fast choices live. On newer versions without that interface,
  Web can save explicit model and reasoning choices for the next message when the public send tool supports them; “Follow computer” clears that choice. Fast remains computer-managed on this route.
  If a large conversation's full state is unavailable, native model and reasoning settings remain visible in read-only mode; unconfirmed Fast settings are not overwritten. Failed model reads offer a retry instead of showing automatic defaults.
  Existing Desktop tasks read and update permissions through the native owner while idle. Changes apply only to that chat; custom configurations are identified explicitly, and full access remains gated by the connector.
  Before Desktop takes ownership of a new chat, Web reads saved permissions and can update them while idle, without navigating the computer. Saving briefly loads and releases the task, verifies persistence, and rejects conflicting changes; ordinary reads add no polling.
  Choose permissions before creating a chat; the first message uses that selection, which is remembered per device only when submitted.
- **Answer task questions** — choose suggested answers or enter your own in question cards, including those from
  `request_user_input_async`. Answered state syncs with Desktop and full exchanges remain expandable; answering preserves
  the chat draft, and preselected options are never submitted automatically.
- **Handle task approvals** — approve once or reject connector-owned requests and supported Desktop command, file and permission requests from Web. Decisions are bound to the current request and owner; expired requests cannot approve later actions. Unsupported requests remain on Desktop.
- **Upload files and paste screenshots** — select or paste up to eight PNG, JPEG or WebP images per message in chat or a new task. Review and remove individual images before sending. Sent images stay together in the conversation history.
  General files (including ZIP, PDF, Office documents and binaries) support up to 100 MB, chunked transfer with progress,
  unchanged bytes on the selected execution node, and persistent message links. Send general files one at a time.
  When the Desktop connection supports text-only delivery, Codex receives references to the uploaded screenshots. Uploading never executes a file; temporary attachments older than 24 hours
  may be cleaned up by later uploads.
- **Preview images and local files** — enlarge sent or generated images and open linked Markdown, source, config,
  logs and SVG with syntax highlighting, Mermaid diagrams and isolated visualizations. HTML offers page/source views,
  lazy local images and relative file navigation. Historical generated images
  can be recovered from the selected node while their original files remain available.
- **Review code changes by turn** — open a completed turn's Diff on demand, with file boundaries, old and new line
  numbers and optional wrapping on narrow screens. Oversized content is marked as truncated; unavailable historical
  diffs never fall back to unrelated changes in the current working tree.
- **Track context usage** — the status ring shows context usage and token details reported by Codex. Timeline markers
  retain compaction progress, elapsed time and completion, with before/after usage when available for longer tasks.
- **Bring results back** — copy replies and download files from the selected node after confirmation, including from
  previews. Downloads try to keep the screen awake; interrupted foreground transfers pause safely and resume when
  the approved browser reconnects.
- **Authorize browser actions (experimental add-on)** — an optional extension shares chat and the current task in its
  side panel. Pair once, then authorize pages for snapshots, screenshots, zoom, clicks, input, scrolling and navigation,
  with new-tab following. Disabled by default; see the [extension instructions](extension/README.md) and
  [development plan](docs/browser-agent.md) for setup and limitations.
- **Recover from disconnections** — browser, Relay and connectors reconnect and resynchronize without duplicating
  accepted messages, so you can keep following the original task after a network change.
- **Approve every endpoint** — browsers pair through a ten-minute, single-use link and then use persistent device keys;
  connectors also require a secret and explicit owner approval. Application traffic between browser and connector is
  end-to-end encrypted, and personal computers make outbound connections only.

## Architecture

<p align="center">
  <img src="docs/assets/how-it-works.svg" alt="Codex Anywhere architecture: a mobile browser selects an outbound Windows or headless ECS connector through a self-hosted relay" width="100%">
</p>

```text
phone / browser ── WS or WSS ──> your ECS/VPS relay
                                      ▲       ▲
Windows connector ── outbound WSS ────┘       └── loopback WS ── ECS connector
        │                                                        │
        └── Codex Desktop / app-server + local projects          └── Codex CLI app-server + ECS workspaces
```

Every connector has a stable route and connects outward to the relay. The browser opens one authenticated
end-to-end encrypted channel to the selected route. Application requests, responses, events, previews, and
file chunks stay on that channel; the relay authenticates devices and routes ciphertext without keeping a
conversation database.

Each connector starts its own Codex app-server. A Windows connector uses `desktop` mode: existing Desktop
sessions keep Desktop ownership, subscribe to bounded live operational state, and read history through paginated adaptive polling. A Linux/ECS connector uses `headless`
mode and owns new and resumed sessions through its app-server, so work can continue without a desktop
login. Connector-owned runs support native events, steering, stopping, Web approvals, and per-task
permission modes. Desktop activity is optional status enrichment: session listing returns from app-server
data immediately, then pushes changed Desktop statuses as soon as the background batch completes.
Browsers share at most one batch per six seconds, covering the latest 50 tasks plus pinned tasks;
the 15-second cache and revision checks prevent stale responses from overriding newer status.
No per-task history reads are needed, and an unavailable Desktop bridge cannot hold up startup.
Desktop snapshot streams use a separate IPC connection from message delivery and model settings;
oversized snapshots cannot close the command connection. Concurrent snapshot reads are coalesced,
failed reads back off for 30 seconds, and incremental patches copy only changed branches.
Current model/effort reads do not wait for full conversation snapshots. Model catalogs refresh in the
background when cached; concurrent catalog, owner and session-list reads share work. On reconnect or
resume, Web cancels obsolete model requests and retries a transient read once with bounded deadlines.
Native frames are assembled without repeatedly copying partial payloads. Authenticated
`connector.diagnostics` returns bounded operation timings and error categories, without message content or credentials.
Codex Anywhere does not implement ACP.

## Security at a glance

<p align="center">
  <img src="docs/assets/security-model.svg" alt="Codex Anywhere security model: layered device authentication, a self-hosted relay trust boundary, and Codex execution and files on the selected node" width="100%">
</p>

| Boundary | Current protection |
| --- | --- |
| Browser access | Single-use pairing followed by an approved Ed25519 device identity; no shared browser login token |
| Application traffic | Authenticated X25519 exchange and XChaCha20-Poly1305 encryption between browser and connector |
| Execution nodes | Outbound connections only; Windows credentials use current-user DPAPI, while the Linux service keeps a mode-0600 environment file and device identity |
| Files | Root-bound image and bounded text/code/Markdown previews, confirmed resumable downloads bound to one approved device and file, and sandboxed visualizations |
| Relay | Loopback-bound reference service, reduced container privileges, bounded logs, and private device trust/activity records |

The relay is still trusted infrastructure: it serves Web code, manages device trust, and can observe routing
metadata, timing, and ciphertext size. A compromised relay, browser profile, or connector computer is not
made harmless by end-to-end encryption. Direct `ws://` keeps application frames encrypted but does not
protect Web delivery, pairing, or metadata. Prefer WSS, a VPN, or a secure tunnel on untrusted networks.

Read the honest threat model and incident steps in the [security policy](docs/SECURITY.md).

## Deploy

You need:

- a reachable Linux ECS/VPS with Git, Docker Engine, and Docker Compose v2; add Node.js 22.12+ and an
  authenticated Codex CLI when the same host should also run a 7×24 connector;
- a Windows computer with Codex Desktop/CLI, Node.js 22.12+, Git, and PowerShell;
- a browser-reachable entry point. A domain, certificate, and reverse proxy are optional; WSS is
  recommended over public or untrusted networks.

Start the relay:

```bash
git clone https://github.com/gaotong132/codex-anywhere.git
cd codex-anywhere
./scripts/relay.sh setup
```

Install one or more connectors, approve each with `./scripts/relay.sh approve`, and create a browser pairing
link with `./scripts/relay.sh pair <public-url>`. The [deployment guide](docs/deployment.md) covers both the
Windows/Desktop and Linux/ECS headless modes, environment switching, and maintenance commands.

The reference service binds to `127.0.0.1:3300`; do not expose that port directly to the public internet.
The address is useful only for same-computer development unless an ingress, VPN, or tunnel provides the
remote entry point.

## Develop

Requirements: Node.js 22.12+ and an authenticated Codex CLI.

```bash
npm ci
npm run check
npm run build
```

Application source and tests use strict TypeScript. The generated JavaScript in `build/` and bundled Web
assets in `dist/` are build output and are not committed. See [Contributing](docs/CONTRIBUTING.md) for the
repository map and protocol rules. Release highlights are recorded in the [changelog](CHANGELOG.md).

## Community

Share setups and ideas in [GitHub Discussions](https://github.com/gaotong132/codex-anywhere/discussions),
or report reproducible problems through [Issues](https://github.com/gaotong132/codex-anywhere/issues).
Please report security concerns privately through the [security policy](docs/SECURITY.md).

## License

[MIT](LICENSE)
