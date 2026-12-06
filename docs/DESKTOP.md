# NexCode desktop

NexCode Desktop uses Tauri 2, React, TypeScript, and a lazy-loaded CodeMirror 6 editor. The native process owns the selected folder and starts the existing NexCode CLI in `rpc` mode using a Node runtime resolved from the launching user's PATH. The staged resource contains the compiled TypeScript engine and the existing Linux native workspace reader. The webview does not get a generic shell, filesystem API, credential API, or provider transport.

The bridge scopes requests to the primary local app origin, checks a literal method allowlist, bounds request and response frames, filters stale connection generations, and sends only framed JSON-RPC through stdio. Closing the application cleans up the owned engine subprocess. Credentials and proxy variables are not inherited. Desktop-session coordinates are forwarded only for the existing diagnostic checks. Session state remains in the usual private NexCode SQLite location outside the workspace. Untrusted code and logs render as text.

The workbench can browse safe files, inspect Git changes, start a read-only mock plan, show streamed activities, cancel, and reconnect to saved sessions. The provider/model selector inspects catalog metadata rather than activating routes. Provider rollout and credentials remain in the authorized CLI. The editor's scratch buffer is in-memory. Real Git diffs are read-only. Approval buttons apply only to the explicitly labeled disposable engine rehearsal. Terminal output displays engine and fixed diagnostic events. Host terminal dispatch and filesystem mutation still require the existing Phase 1C activation gates.

## Ubuntu 24.04 prerequisites and launch

Install the development libraries, then select Node.js 24.22.3 from the repository's `.nvmrc` with an installed version manager. Run the app from a terminal where this Node version is on PATH. Install Rust with the official Rust installer and select a current stable toolchain supporting Rust 1.92 or newer.

```sh
sudo apt-get update
sudo apt-get install --no-install-recommends build-essential pkg-config git ripgrep \
  libwebkit2gtk-4.1-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
nvm install
nvm use
npm ci --ignore-scripts
npm --prefix desktop ci --ignore-scripts
npm --prefix desktop run tauri -- dev
```

To build a local binary or Debian package, use the commands below from the repository root. System packaging is optional and still requires Node.js 24.22.3 available on the app's launch PATH, Git, and ripgrep. The Node executable is separate from the included NexCode resources.

```sh
npm --prefix desktop run tauri -- build --no-bundle
npm --prefix desktop run tauri -- build --bundles deb
```

A build result does not establish graphical or application acceptance. Open the app and select a disposable Git checkout containing a tracked text file with an unstaged change. Submit a mock plan, check streamed activity and task completion, and inspect the file in Editor and Diff. Run the disposable rehearsal and approve each preview explicitly. Open Providers and check qualification and quota states. Run Terminal diagnostics, check the current sandbox status, and verify that no host command entry is exposed. Cancel a plan and use the saved session to resume. Reconnect in Settings and confirm the session is still present. Check keyboard-only navigation, light/dark switching, and the narrow-width sidebar.

## Automated checks

```sh
npm run lint && npm run typecheck && npm run build && npm test
npm --prefix desktop run lint
npm --prefix desktop run typecheck
npm --prefix desktop test
npm --prefix desktop run build
npm --prefix desktop exec -- playwright install chromium
npm --prefix desktop run test:browser
```

Set `NEXCODE_CHROMIUM=/usr/bin/chromium` to use an existing Chromium and `NEXCODE_SCREENSHOTS=/absolute/path` to save verified UI screenshots from the test. The browser integration fixture runs the actual headless engine via test-only Playwright bindings. It is not part of the production bundle and does not test Tauri IPC or desktop window startup. The native bridge tests check the method allowlist and launch the staged engine over real stdio. Run it with `cargo test --locked --manifest-path desktop/src-tauri/Cargo.toml` after staging resources with `npm --prefix desktop run engine` and building the frontend.

The Tauri debug build with bundled frontend assets succeeded on Debian 13 with user-local Rust and WebKitGTK development libraries. An isolated Xvfb launch reached WebKitGTK, which could not spawn its system-installed `WebKitNetworkProcess` at the distribution's absolute path. No native window was verified. Full WebKitGTK runtime and desktop packaging still require host verification. Sandbox and provider activation require their own acceptance tests even after the window launches.

The Security panel now links the local host acceptance command by name. Headless owner-reported results on Ubuntu 26.04.1 describe Phase 2 only. Use the complete native graphical smoke above on that computer before accepting Phase 3 runtime behavior. [Physical Ubuntu evidence](UBUNTU_ACCEPTANCE.md)

The Providers panel includes an Add provider guide, public issuer fingerprints and revocation status, and request usage, reported lifetime tokens and cooldown indicators. Run the credential and permit wizard in the local terminal. The provider panel shares the engine's quota data over stdio. [Provider onboarding](PROVIDER_ONBOARDING.md)
