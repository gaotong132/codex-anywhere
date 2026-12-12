# Contributing

English | [简体中文](CONTRIBUTING.zh-CN.md)

Documentation for **v0.4.5 (2026-10-22)** · [Release and upgrade](release-0.4.5.md) · [Documentation index](README.md)

Thanks for improving Codex Anywhere. Keep changes aligned with its purpose: a single-user, self-hosted
mobile Web bridge for Codex running on the user's own execution nodes.

## Get started

Requirements: Node.js 22.12+ and npm. CI covers Node.js 22 and 24.

```bash
npm ci
npm run check
npm run build
```

Source and tests use strict TypeScript; styles use SCSS. Do not commit generated `build/` or `dist/`
output. Add focused tests for every changed protocol, authentication, reconnect, history, approval,
attachment, file-access, or rendering behavior.

## Repository map

| Path | Responsibility |
| --- | --- |
| `web/src` | React mobile UI, SCSS, localization, browser identity, history, previews, and rendering |
| `src/server` | HTTP/WebSocket relay, endpoint authentication, routing, and device registry |
| `src/connector` | Codex app-server/Desktop integration, history, files, approvals, and reconnect |
| `src/shared` | Strict protocol, authentication, encryption, activity, message, and shared file-type primitives |
| `src/browser-control` | Session/document grants, request lifetime, and MCP interface for the experimental add-on; disabled by default, opt-in |
| `extension` | Independently built MV3 extension; experimental add-on for optional existing-Session browser control |
| `test` | Integration, behavior, security, and regression tests |
| `scripts` | Relay administration plus Windows and Linux connector installation/watchdogs |
| `docs` / `deploy` | User documentation, diagrams, and optional ingress example |

### Where to make changes

| Change | Start here |
| --- | --- |
| Initial history, polling or reconnect | [Page loader](../web/src/history-page-loader.ts), [live updates](../web/src/live-history.ts), [request lifecycle](../web/src/bridge-request-manager.ts) |
| Model and permission settings | [Per-session configuration](../web/src/session-configuration.ts) and [Desktop capabilities](../src/connector/codex-desktop.ts) |
| Message identity, older pages or partial snapshots | [History reconciliation](../web/src/history-merge.ts) and [history tests](../test/history-resume.test.ts) |
| Reading saved conversations and settings | [Bounded rows](../src/connector/rollout-file.ts), [history projection](../src/connector/rollout-tail.ts), [saved settings](../src/connector/rollout-settings.ts) |
| Outbound RPCs and concurrent reads | [RPC lifetime](../src/connector/app-server-rpc.ts) and [shared reads](../src/connector/inflight-reads.ts) |
| Device presence and encrypted frame routing | [Routing](../src/server/relay-routing.ts) and [device approvals](../src/server/device-registry.ts) |

Keep the top-level UI and app-server adapter focused on orchestration. Share only identical in-flight reads.
Include every result-changing option in the key, and clear affected reads after a history replacement.
Keep ordered writes, approvals and message delivery separate. Test late responses after a session switch or deletion.

## Design rules

1. Preserve the single-user, self-hosted architecture. Do not add telemetry, hosted conversation storage,
   a general remote shell, automatic forks, or automatic device trust.
2. Never expose credentials, device identity material, raw tool output, or unnecessary local paths in
   logs or the Web UI.
3. Keep explicit confirmation for local file downloads and privileged Codex actions. Inline previews
   must stay bounded, type-allowlisted, and read-only. Text and linked raster previews accept readable absolute paths without workspace-root restrictions; managed generated-image and upload readers retain their own directory checks. Desktop-owned approvals must not
   be presented as Web-actionable.
4. Treat protocol, filesystem, reconnect, rollout/history mapping, optimistic messages, and live animation
   changes as security- or correctness-sensitive. Add a regression test for the failure mode.
5. Keep long-session work bounded and incremental. Avoid full-history reads, unstable React keys, and
   animation state derived from changing transport snapshots. Open the latest page first, enable older-page
   loading only after explicit upward browsing, preserve the scroll anchor, and surface retryable failures.
6. Treat an execution environment as an isolation boundary. Requests, secure channels, session selection,
   unread state, remembered paths, downloads, and attachment recovery must never silently move to another
   connector route. Switching environments may leave accepted work running on the previous node.
7. Update English and Simplified Chinese docs together when behavior, setup, trust boundaries, or commands
   change.
8. Treat Codex Desktop status as best-effort enrichment. Session listing and startup must not wait for it;
   coalesce concurrent refreshes, bound native calls, and keep app-server state as the fallback.
9. Stop only the connector-owned turn whose thread identity matches the current session. Do not substitute
   process termination, task archival, or a Desktop-owned action for the official app-server interrupt.
10. Bind native Desktop task calls to the destination itself. Never pick another business task as a caller
    or controller: Desktop records it as the source of a delegation and may cause replies to cross projects.
    Test both source and destination, including concurrent delivery and failure paths; a mocked success
    response alone does not prove task isolation.

The network protocol has one exact current version. Do not add plaintext, old-version, or
missing-capability compatibility paths. A mandatory wire-format or capability change must update browser,
relay, and connector together, bump the protocol version, and reject outdated peers in tests. A new
coordinated action still requires browser/connector routing tests and same-revision deployment even when
it does not change the mandatory capability set.

Keep pull requests small enough to review and explain the user-facing result. Add a dependency only when
it removes meaningful maintenance burden, is actively maintained, and does not weaken the browser,
relay, or local-computer trust boundary. Load large renderers on demand, bound their input, sanitize any
generated markup, and preserve a safe plain-text fallback.

## Extra checks
Release checklist: keep root package/lockfile, source extension manifest and MCP server version aligned. Build the
extension from the same commit and compare fingerprints across deployment hosts; generated `extension/dist` remains
untracked. Publish an annotated tag only on the checked commit. See [release instructions](release-0.4.5.md#upgrade).

For history changes, test summary RPCs as well as complete and truncated rollout rows. Cover generated-image references,
pagination deduplication and cache invalidation without transferring Base64 payloads. Keep dated validation reports historical.



- For Browser Agent work, read [the development plan](browser-agent.md), run `npm run test:extension`
  as well as the normal checks, and test cancellation, document replacement, and concurrent task bindings.
  Never treat model-provided task identifiers or a browser tab ID alone as authorization. Keep remote
  access disabled until trusted task binding and encrypted endpoint pairing pass end-to-end tests.

- Keep shared click/focus rules in `styles/_interaction.scss`; add hover styling through its capability-gated
  mixin. Preserve keyboard `:focus-visible` and persistent selected states, and ignore touch/drag movement
  when updating hovered menu options.
- When POSIX service scripts change, run `sh -n` on each changed script.
- Keep helper commands and both deployment guides synchronized.
- For multi-environment changes, test at least two simultaneous connector routes and both `desktop` and
  `headless` delivery modes.
- Verify mobile layout for long titles, filenames, progress text, and three-line activity status. File
  preview changes must also cover long code lines, syntax-highlight fallback, Download/Close controls,
  and the binary or unsupported-file path.
- After changing the mobile UI, run `npm run docs:hero` to regenerate the README hero from the
  docs-only React fixture. Set `CODEX_ANYWHERE_BROWSER` when Edge or Chrome is not auto-detected.
- Before a release tag, confirm the package version, update all user documents, run checks and builds,
  and tag the exact tested commit.

## Security and test data

Use GitHub private vulnerability reporting for security issues. Public issues, screenshots, fixtures, and
examples must not contain credentials, real private hosts, personal project names, conversation content,
or real local paths. Use reserved example domains and documentation IP ranges.

## Resource and release checks

Use `src/connector/bounded-file.ts` for bounded previews and file snapshots; keep path authorization at the caller. Use `request-replay.ts` for mutation replay state: pending work must never be evicted with completed results. Regression tests must cover cache churn/reconnect, concurrent opens, shutdown, short reads and mutation during the final chunk.

`npm run check` now includes `npm run check:docs`: local Markdown links, heading anchors, current guide headers and matching package/lockfile/extension/MCP versions. Dated reports keep their original evidence. Record the current and previous deployment image IDs; after validation, inspect all containers and concurrent builds before removing exact obsolete project image references. Keep the two latest deployments and required base/container images; never use global prune or delete shared caches/volumes for release cleanup.
