# Phase 6 Ubuntu installation pilot

Use Ubuntu 26.04 x86_64. The packages are test candidates. Mock mode is available without a provider. Production command execution, live provider activation, workspace mutation and external MCP dispatch remain gated.

## Install and verify

1. Download and extract the `nexcode-linux-test` artifact from the [Linux release candidate workflow](https://github.com/probal2005/NexCode/actions/workflows/linux-candidate.yml). Keep its Debian package, AppImage, and SHA256SUMS together.
2. Inspect the checksum manifest and verify both packages before running them. Installation is a separate explicitly approved operation. The acceptance script installs no software and changes no system configuration.

```bash
cd ~/Downloads/nexcode-linux-test
sha256sum -c SHA256SUMS &&
  sudo apt install --reinstall ./nexcode-amd64-test.deb
```

Launch **NexCode AI** from the application menu. If testing the AppImage separately:

```bash
chmod u+x ./nexcode-amd64-test.AppImage
./nexcode-amd64-test.AppImage
```

Remove the Debian package with `sudo apt remove nex-code-ai` if desired. Existing private state remains outside the package. Use a separate user or a private copy of state to test upgrades, and preserve the pre-upgrade backup before opening the candidate. [Migration and recovery](PHASE5_ACCEPTANCE.md#recover-a-failed-migration)

## Run automated acceptance

Use an ordinary logged-in user with the package prerequisites already installed. Follow [Linux packaging](LINUX_PACKAGING.md) for GTK/WebKitGTK and Rust. The script writes a sanitized private report and discards transient command output. Exit 0 means runnable checks passed with no blockers, exit 1 means at least one failure, and exit 3 means at least one prerequisite blocked a check. Physical checks and privileged package installation are reported separately.

```bash
cd /home/probal/NexCode
git fetch origin phase-6/stable-release
git switch --track origin/phase-6/stable-release
. "$HOME/.nvm/nvm.sh"
nvm use
npm ci --ignore-scripts
npm --prefix desktop ci --ignore-scripts
PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 npm --prefix desktop exec -- playwright install chromium
NEXCODE_PACKAGE_DIR="$HOME/Downloads/nexcode-linux-test" npm run verify:ubuntu
```

If the local branch already exists, switch to it and fast-forward from `origin/phase-6/stable-release`. Use `NEXCODE_CHROMIUM=/usr/bin/chromium` to select an existing Chromium instead. Run the cgroup check separately with `node scripts/verify-cgroup.mjs --broker` when troubleshooting the user systemd service. It runs fixed disposable commands through the real broker with service-level CPU, memory and task ceilings, and checks descendant membership, cancellation, read-only filesystem containment and network namespace separation. This fixture does not wire cgroups into production dispatch or prove saturation resistance and crash recovery for all workloads.

## Finish physical acceptance

- From the installed launcher, open a disposable repository, run first-launch diagnostics, inspect provider options and finish setup in mock mode.
- Restart the installed app. Confirm setup completion persists and paused sessions can be resumed. Exercise file tabs, both diff layouts, cancellation, and the disposable approval workflow.
- Upgrade a private Phase 3 state copy to schema 9 and reopen it with the candidate. Keep the original intact. Compare session history, trusted issuer fingerprints and quota counters.
- Measure native window startup and idle RSS on the target laptop. Record fixture timings and whether both packages launch without Node on PATH.
- In the local engine CLI, wait for the existing quota window and follow [Cloudflare qualification](PROVIDER_ONBOARDING.md#retry-after-an-authentication-failure). Reuse the issuer, replace expired or mismatched permits, and approve only the synthetic probe. Compare resulting usage with the official account dashboard.

## Final consolidated sweep

After placing the CI packages together, replace the last command above with:

```bash
NEXCODE_PACKAGE_DIR="$HOME/Downloads/nexcode-linux-test" npm run verify:final
```

This verifies the checkout against the Phase 6 baseline, runs the Ubuntu checks, and records the remaining physical and live activities in one private report. The package test uses a private snapshot and rejects unlisted files, symlinks, duplicate entries and checksum mismatches. Obtain the manifest from the trusted CI archive. Install and launch only after the integrity check. Databases and credentials remain untouched.

The disposable broker test also drives CPU saturation and attempts a bounded set of child processes to verify kernel throttling and task-count events. Target-host memory pressure, broker crash recovery, and production per-command aggregate isolation remain separate release gates.

### Physical Ubuntu 26.04 acceptance evidence

The owner reported passing the native mutation conflict check, NexCode Secret Service round trip, sandbox process-tree and per-process resource checks, writable fixture containment, and the disposable cgroup v2 service and application-broker fixture. Engine and desktop builds and tests, Chromium integration, the Tauri debug build, and Rust bridge tests also passed.

The run reported 2,157 ms for cold indexing and an invalid −445 ms for repeat indexing. The old harness subtracted wall-clock timestamps, which can move backwards. Both measurements from this run are excluded from performance acceptance. The benchmark now uses a monotonic clock and fails if elapsed time is invalid. Package verification remains pending because the CI archive had yet to be downloaded and extracted.

The disposable cgroup result applies to its bounded workload. Production isolation acceptance still requires production-equivalent per-command containment, aggregate memory saturation, and crash recovery evidence. Physical installed-application acceptance and live provider qualification remain separate.
