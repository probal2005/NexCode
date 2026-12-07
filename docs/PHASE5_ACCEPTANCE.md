# Phase 5 release candidate acceptance

Production release is gated on the target Ubuntu installation, provider qualification, and containment evidence. The candidate runs read-only workbench tasks with the deterministic mock. Fixture success does not enable production writes, commands, Git mutations, external MCP dispatch, or live provider routes.

1. Install the amd64 test package using [Linux packaging](LINUX_PACKAGING.md). Verify its SHA-256 first. Launch **NexCode AI** from the application menu, without starting a development server or setting up Node.
2. In first launch, open a disposable Git workspace and run compatibility diagnostics. Inspect the sandbox and keyring results. Open Providers to inspect trusted issuers, quotas and model metadata. Continue with mock mode, review the read-only permissions summary and finish setup. Confirm it stays dismissed across a restart. Reopen it from Settings when needed.
3. Open files in multiple tabs, inspect SQL and TypeScript source, run a Review task, cancel another task, and resume it. Verify both diff views, local Git history, and approval-bound fixture rollback. Check keyboard focus, theme switching and readable failure states.
4. Close every NexCode process. Copy the private state directory to a new private location outside the workspace. Preserve the original directory and any SQLite companion files. Try schema 8 migration and schema 9 reopen on the copy, using the separately selected state directory. Compare sessions, issuer fingerprints and quota counters. A failed migration should leave the original backup intact.
5. In a logged-in Ubuntu session, run `node dist/cli.js verify-local` and `node scripts/verify-cgroup.mjs` from the checkout. The latter uses a disposable systemd user service with 128 MiB memory, 25% CPU and 24 tasks. It checks limit readback, descendant membership and teardown. It establishes no application-broker containment, so production command dispatch still requires independent end-to-end acceptance.
6. Run `node dist/cli.js --workspace "$PWD" chat` and use `/setup cloudflare` only after reviewing current account and model eligibility. Reuse the enrolled issuer and correct credential binding, wait for the existing quota window, then approve the synthetic probe explicitly. A signed permit alone leaves activation gated. [Provider steps](PROVIDER_ONBOARDING.md)
7. On the target hardware, record cold startup and ready RSS for the native desktop and engine, cold and warm indexing, cancellation, and package compatibility. Keep cloud and physical-host timings separate.

## Recover a failed migration

Keep NexCode closed while copying state; never delete a database, journal or quota record to bypass an error. For the default data path in a Bash terminal:

```bash
source_state="${XDG_STATE_HOME:-$HOME/.local/state}/nexcode"
review_state="$(mktemp -d)"
cp -a "$source_state/." "$review_state/"
chmod 700 "$review_state"
node dist/cli.js --data-dir "$review_state" sessions
```

If initialization reports `DATABASE_BUSY`, close other processes using the copied state and retry. If it reports `DATABASE_MIGRATION`, keep the failed copy for diagnosis and test a known-good backup in a new private directory. Keep the original and backup private. Phase 5 uses schema 9, and Phase 3 requires its separate version 8 backup.
