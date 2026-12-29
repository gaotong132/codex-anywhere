# Codex Anywhere

English · [简体中文](README.zh-CN.md) · [Quick start](#quick-start) · [Setup guide](docs/deployment.md) · [All docs](docs/README.md) · [v0.4.5](docs/release-0.4.5.md)

**Pick up a Codex session on your phone, right where you left off.**

Codex Anywhere is a self-hosted web app for personal use. All you need on your phone is a browser.

## Two requirements to consider first

1. **The machine running Codex must stay powered on, awake and online.** If you shut down your computer, the relay won't take over its sessions.
2. **You need a relay server.** Both your phone and the machine running Codex must be able to reach it. If you run Codex on a Linux server, that same server can host the relay.

If either requirement is hard to meet right now, you can bookmark this guide and come back when you're ready.

Self-hosting gives you **independence, security and control**. You choose where Codex runs and where your
project files live. Messages and files are end-to-end encrypted between your browser and the connector.
You decide which devices can connect and can revoke access at any time.

![Mobile views of the session list, live progress and a file preview](docs/assets/readme-hero.png)

## What can I do on my phone?

- **Continue a conversation** with live progress, tool summaries and context usage. Long chats open at the latest messages. Scroll up for earlier history.
- **Send up to 8 screenshots** in one message or upload a separate file, such as a PDF or ZIP, up to 100 MiB.
- **Review changes** by tapping the file count to inspect the diff for a turn. Preview source code, Markdown, Mermaid diagrams, HTML and images.
- **Download results** by tapping Download on a file card and confirming. Resume interrupted transfers in the same browser.
- **Switch machines** from the sidebar. With two machines online, tap either name to switch.


## Where should Codex run?

Install a connector on each machine. When you switch machines, running tasks, sessions and files stay on the original machine.

| What you want to do | Where to run Codex |
| --- | --- |
| Continue a conversation from Codex Desktop | Keep your **Windows PC** awake and online with Desktop running and signed in. |
| Run tasks while your laptop is off | Sign in to Codex CLI on a **Linux server** and start the task there. Separate sessions can run in parallel. |

**Model and permission controls** depend on where the session runs. On supported Desktop versions, you can
choose the model and reasoning effort for your next message. Some versions require you to approve requests,
stop tasks or change permissions on the computer. For connector-managed tasks you can handle approvals and stop
the current turn in the browser. See [Desktop support](docs/deployment.md#desktop-support).

## Quick start

The [relay](docs/assets/how-it-works.svg) serves the web app and connects your browser to your machines.
Your PC initiates the connection, so it needs no public IP or open inbound ports.

Copy the [deployment prompt](docs/deployment.md#the-easiest-route-let-codex-handle-deployment) to have Codex help with setup, or follow the steps below.

1. **Start the relay** on a Linux server with Git, Docker Engine and Docker Compose v2.

   ```bash
   git clone https://github.com/gaotong132/codex-anywhere.git
   cd codex-anywhere
   ./scripts/relay.sh setup
   ```

   Keep `127.0.0.1:3300` private. [Set up access](docs/deployment.md#1-start-the-relay) through an HTTPS/WSS reverse proxy, a private VPN or a secure tunnel.

2. **Install a connector** for [Windows](docs/deployment.md#2a-install-a-windowsdesktop-connector) or [Linux](docs/deployment.md#2b-install-a-724-linuxecs-connector).
   Use Node.js 22.12+ and the same Git commit as the relay.

3. On the relay, run `approve` once per new connector, then **generate a pairing link** with `pair`.
   Replace the example URL with the address you use to reach the web app.

   ```bash
   ./scripts/relay.sh approve
   ./scripts/relay.sh pair https://codex.example.com
   ```

   The link **works once and expires in 10 minutes**. Open it on your phone or scan the QR code.
   Tap **Pair**, select a machine and open a session or start a new one.

## Security and support

The relay serves the web app, manages trusted devices and sees connection metadata.

A paired browser can read your sessions and preview some files outside the project directory. Only pair browsers you trust. Report security issues privately using the [security policy](docs/SECURITY.md).

[Troubleshooting](docs/deployment.md#troubleshoot) · [Browser extension (experimental)](extension/README.md) · [Changelog](CHANGELOG.md) · [Contributing](docs/CONTRIBUTING.md) · [Discussions](https://github.com/gaotong132/codex-anywhere/discussions) · [Issues](https://github.com/gaotong132/codex-anywhere/issues)

An unofficial community project, independent of OpenAI. [MIT license](LICENSE)
