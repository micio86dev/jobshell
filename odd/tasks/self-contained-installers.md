# Self-contained installers (0.4.1)

Objective: an installed Jobshell runs searches on Windows, macOS and Linux without the repository or a Node install.
Branch `feature/self-contained-installers` from `develop` (git flow). Delivery: `single-pr`. Tests: `node --test "test/*.test.ts"` in `poc/job-agent`, `make test`.

## Specs

- S1. "deve girare anche su windows!" The installed app runs the agent on Windows, macOS and Linux.
- S2. "procedi con la 0.4.1 con installer autosufficienti": installers contain the agent, its production dependencies and a Node runtime.
- S3. API keys saved in the app are usable by the agent on Windows and Linux. Keys stay in the OS keyring and process memory, never in files or arguments. macOS behaviour is unchanged.
- S4. Claude Code, Codex, Gemini CLI and OpenCode are found and started on Windows (`.exe` and `.cmd`), with no argument able to reach a command interpreter as syntax.
- S5. CI proves it on Windows: job-agent tests and a packaged-agent smoke run.

## Tasks

- T1 (S3, S4) inline: agent keys and Windows program launch.
- T2 (S1, S3) inline: desktop app paths, bundled runtime lookup, key hand-off, no console windows.
- T3 (S2, S5) inline: bundle staging script, bundle config, release and CI workflows.
- T4 (S1) inline: docs, changelog, version 0.4.1, independent verification, release.

## Log

- L1 (2026-12-14): "sì, procedi con la 0.4.1 con installer autosufficienti". Earlier: "deve girare anche su windows!", "dobbiamo usare sempre git flow".
- Evidence: `app/src/agent.rs` `agent_dir()` is baked from `CARGO_MANIFEST_DIR`; `tauri.conf.json` bundles no resources; `job-agent/src/secrets.ts` calls only macOS `security`; v0.4.0 `release.yml` failed on two Windows-only tests.
- v0.4.0 stays an unpublished draft.
- Assumption: the dedicated browser (Chrome for Testing) stays a separate, user-provided install.
- Verification (independent): B1 Windows `\\?\` resource path, B2 Linux keys lost at reboot, B3 keys given to scripts that need none. All three fixed in one batch; a self-check now runs the agent through the app's own path resolution.
- Known limits, not changed: the long-lived bridge keeps the keys it started with on Windows/Linux; `chrome_path()` still points at a developer checkout.
