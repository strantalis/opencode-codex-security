# Architecture

The plugin runs in the local OpenCode server and wraps three SDK calls: `run`, `generatePolicy` and `validate`. The terminal and Desktop views talk to it over a typed plugin RPC; the session's model talks to it through tools.

| File                                                                 | Role                                                                                                                 |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `src/plugin.ts`                                                      | Registers the RPC, tools and skill, wires events, cleans up.                                                         |
| `src/tools.ts`                                                       | The model-facing tools, and the notices posted into the session that started a scan or operation.                    |
| `src/skill.ts`                                                       | The bundled `codex-security` skill: the multi-repository scan workflow.                                              |
| `src/core/settings.ts`                                               | Merges the user's Codex routing with `codex-security.json`; lists and selects Codex profiles.                        |
| `src/core/scan-plan.ts`                                              | Builds a preview by calling the SDK's `preflight`, which validates scope, context, mode, cost limit and credentials. |
| `src/core/status.ts`                                                 | The resolved setup (route, config files, profiles, Node and Python) for `security_status` and the `setup` RPC.       |
| `src/core/planned-scan.ts`                                           | Previews, runs, the two-run limit, and history.                                                                      |
| `src/core/codex-adapter.ts`                                          | Runs one scan and projects SDK callbacks into UI state.                                                              |
| `src/core/security-operations.ts`                                    | Policy drafts (with owner questions), validation and fixes.                                                          |
| `src/core/patch-workspace.ts`                                        | The throwaway git worktree a fix is written in, and the diff, apply and discard steps.                               |
| `src/core/run-history.ts`                                            | One private JSON file per run under `$XDG_STATE_HOME/opencode/codex-security/runs/`.                                 |
| `src/core/run-telemetry.ts`, `result-summary.ts`, `report-safety.ts` | Projections of SDK activity, usage and results for display.                                                          |
| `src/tui.tsx`, `src/tui/`, `src/security-tui-operations.tsx`         | The terminal view. It follows server events instead of polling.                                                      |
| `src/gui/`, `gui/plugin.toml`                                        | The Desktop view for OpenCode Desktop 2.6 and newer. See [The Desktop part](#the-desktop-part).                      |

## How a scan runs

1. **Prepare.** `prepareScan` resolves the repository (the session workspace, or an explicit path), loads settings and calls `preflight`. Nothing is sent anywhere. The result is an immutable plan holding the exact `codexOverrides`, auth mode and scan options.
2. **Approve.** The UI shows the plan and the user confirms. For the model, `security_scan` prepares the plan and passes it to OpenCode's permission check.
3. **Run.** The plan is handed to the SDK as prepared. Settings edited after the preview do not affect it, except a Codex file profile, which the SDK reads itself at this point. Progress, activity and cost arrive through SDK callbacks; findings arrive with the final result.

4. **Notify.** When the run was started by `security_scan` from a session, its end is posted into that session with `ctx.session.synthetic` (queued delivery). OpenCode resumes the session, and the model reads the results through the tools. The notice carries only IDs, status and severity counts, never report text.

Policy and validation follow the same prepare, approve, run shape, and also notify when a policy draft is waiting for owner answers. Notices stop before the plugin shuts down, so cancelling work at shutdown wakes no session.

Context files and the repository are plain paths handed to the SDK. Context may be anywhere on disk; a repository may be a plain folder holding several checkouts, scoped with `scopePaths` (the SDK's "one system across repositories" layout).

## Design choices

- **The SDK validates.** The plugin checks the shape of its own inputs and leaves paths, modes, providers and credentials to the SDK, whose typed errors are shown to the user as written. Unexpected errors are reported generically.
- **Activity is summarised.** SDK activity descriptions can contain commands and model reasoning, so the views show a category ("Reading source") and repository-relative paths instead.
- **Report text is filtered.** Findings and reports pass through a pattern filter for obvious credentials before display and storage. It is a courtesy, not a guarantee.
- **Scope is not a sandbox.** Scope paths tell the SDK what to review. The SDK's own permission profile governs what the scan can read.

## Not implemented

Verifying an existing fix, resuming interrupted scans, and persistence for policy, validation and fix operations.

## The Desktop part

OpenCode Desktop 2.6 runs GUI plugins in its own JavaScript runtime (Psychoscript) on Rune, not in Electron. The package's `./gui-experimental` export points at `gui/plugin.toml`; Desktop loads that folder, whose `init.js` is built from `src/gui/main.ts` as one CommonJS file.

| File               | Role                                                                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `gui/plugin.toml`  | The manifest: id, contract version, and the one capability it asks for, `server-rpc`.                                                     |
| `src/gui/main.ts`  | The window half: registers the Security panel and the `/security` command, and connects server events, the clock and the text fields.     |
| `src/gui/model.ts` | One workspace's state and actions. It calls the server part's RPC through the host and knows nothing about the UI, so tests can drive it. |
| `src/gui/views.ts` | Builds the panel from the state as a tree of the host's `ui.*` nodes. A render changes nothing.                                           |
| `src/gui/kit.ts`   | Small building blocks: callouts, badges, label and value rows, disclosures.                                                               |

- The panel has no typed RPC client. It calls `Server.RpcAsync('opencode-codex-security', method, input, { directory })`, which posts `{ input }` to the server's RPC route and returns `{ output }`, or the declared error with its message. Every call carries the session's own folder.
- It follows the RPC's `changed` and `operationChanged` events (`rpc.opencode-codex-security.*` on the server's event stream). A panel that is not showing only notes that it is out of date, and reloads when it shows again. A slow refresh covers missed events.
- Nothing the host cannot see is drawn: state lives in the workspace model, and each change fires one signal whose version is the render's memo key.
- It needs only what plugin contract 1.21 has, so it runs on every 2.6 release. Badge tones, added in 1.22, are used where the host has them.
