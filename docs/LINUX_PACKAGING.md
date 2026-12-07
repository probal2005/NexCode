# Linux test packages

Build on Ubuntu x86_64 with the Node version from `.nvmrc`, the Tauri development prerequisites, and a current stable Rust toolchain. Use a compatible distribution for the package's GTK and WebKitGTK runtime. The Debian package installs a desktop entry and icon. The installed app starts its packaged engine from the application menu and uses a private SQLite state directory.

```bash
sudo apt-get update
sudo apt-get install -y build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev \
  libssl-dev libayatana-appindicator3-dev librsvg2-dev git ripgrep curl xz-utils
. "$HOME/.nvm/nvm.sh"
nvm use
npm ci --ignore-scripts
npm --prefix desktop ci --ignore-scripts
runtime_dir="$(mktemp -d)"
export NEXCODE_NODE_ARCHIVE="$runtime_dir/node-v24.22.3-linux-x64.tar.xz"
curl -fL https://nodejs.org/dist/v24.22.3/node-v24.22.3-linux-x64.tar.xz -o "$NEXCODE_NODE_ARCHIVE"
npm --prefix desktop run package:deb -- --debug
```

The staging script requires the official archive for the packaging scripts and verifies its pinned SHA-256 before extracting Node and its license. The application selects this runtime before looking for Node on PATH. To attempt both formats, use `APPIMAGE_EXTRACT_AND_RUN=1 npm --prefix desktop run package:linux -- --debug`. The Tauri packaging tool can obtain upstream Linux packaging tools. Keep the application sandbox and host isolation configuration in place.

Install and launch the test Debian package:

```bash
sudo apt install './desktop/src-tauri/target/debug/bundle/deb/NexCode AI_0.1.0_amd64.deb'
nexcode-desktop
```

Open the same launcher from the application menu on subsequent runs. For an available AppImage, run `chmod +x './desktop/src-tauri/target/debug/bundle/appimage/NexCode AI_0.1.0_amd64.AppImage'` and launch it. On hosts with AppImage runtime incompatibilities, use its supported extract-and-run option. Remove the Debian package with `sudo apt remove nex-code-ai`. User state remains in the private data directory.

For upgrade acceptance, use a backup copy of a Phase 3 state database and confirm that the current build can load session history and preserve quota records after migrating to schema 9. The Phase 3 binary expects schema 8, so use the original separate copy when testing rollback to Phase 3. Complete the [native desktop checks](PHASE4_ACCEPTANCE.md) from a logged-in Ubuntu session before signing or releasing packages.

### Phase 5 artifacts

The `Linux release candidate` workflow publishes test artifacts on the development branch. They contain the Debian candidate, a SHA-256 manifest and an AppImage when that optional build finishes. A green workflow alone does not establish that AppImage succeeded. Check the artifact inventory. Test the extracted Debian engine with `bash scripts/smoke-deb.sh PATH_TO_PACKAGE.deb`. This smoke verifies SQL indexing using the packaged Node and native reader with no Node on PATH. It leaves the system package manager unchanged.

The cloud AppImage attempt needs a complete host GTK installation. The previous sysroot build failed in linuxdeploy's GTK input-module cache. Build on Ubuntu with the listed Tauri development packages and use the native desktop acceptance checklist before release. [Phase 5 checklist](PHASE5_ACCEPTANCE.md)
