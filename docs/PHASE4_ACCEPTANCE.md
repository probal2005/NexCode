# Phase 4 Ubuntu acceptance

Start from the verified Phase 3 commit and apply the reviewed Phase 4 changes. Use the compiler, native WebKitGTK 4.1 development packages, Node 24.22.3, and Rust requirements in [the desktop setup](DESKTOP.md). On Ubuntu 26.04.1, the previously accepted Playwright 1.58.2 override targets Ubuntu 24.04 x86_64.

```bash
cd /home/probal/NexCode
. "$HOME/.nvm/nvm.sh"
nvm use
npm ci --ignore-scripts
npm --prefix desktop ci --ignore-scripts
npm run lint && npm run typecheck && npm run build && npm test
npm --prefix desktop run lint
npm --prefix desktop run typecheck
npm --prefix desktop test
npm --prefix desktop run build
PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 npm --prefix desktop exec -- playwright install chromium
PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 npm --prefix desktop run test:browser
npm --prefix desktop run tauri -- build --debug --no-bundle
cargo test --locked --manifest-path desktop/src-tauri/Cargo.toml --features tauri/custom-protocol
node dist/cli.js verify-local
npm --prefix desktop run tauri -- dev
```

- Use fresh data for the first CLI trial via `--data-dir "$(mktemp -d)"`. Keep the same temporary path for the repeat run to observe index reuse. Phase 4 migrates its state database to schema version 9.
- In a disposable Git workspace, inspect relevant files with `repo-context` and change a symbol before re-running the query. Confirm the stale symbol disappears.
- Try each mode, check its visible task outline, and cancel a running task. Reopen and resume a paused session. Confirm the Git worktree is intact.
- Switch between opened files and both diff views. Load local Git history and compare it with Git.
- Run the rehearsal, explicitly approve both previews, inspect the final diff, and roll back the fixture. Confirm the selected checkout was untouched.
- Retest Secret Service and Bubblewrap from the host session. Leave aggregate isolation marked pending until a delegated cgroup fixture verifies aggregate limits and teardown.
- Qualify Cloudflare separately. Follow the [provider retry instructions](PROVIDER_ONBOARDING.md#retry-after-an-authentication-failure) and compare reported usage with the dashboard. Record the exact eligible model and sanitized outcome.

### Completion checks

- Run `node dist/cli.js mcp-tools` and `node dist/cli.js mcp-call workspace_inventory`. Confirm it returns local paths as untrusted data and emits metadata-only audit output. In Providers, inspect the tools listed by the native bridge.
- Run `node dist/cli.js git-rehearse`, review the temporary-only preview, then run it with the printed digest. Verify staging, unstaging, branch commit, conflict detection and merge abort.
- Build and install the debug Debian package using [Linux test packaging](LINUX_PACKAGING.md). Launch from the application menu and test workspace selection, editor, session resume and provider setup handoff. Check the copied Phase 3 database migration before using your normal state.
