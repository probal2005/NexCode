#!/usr/bin/env bash
set -uo pipefail
umask 077
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
cd -- "$repo" || exit 1
report=$(mktemp "${TMPDIR:-/tmp}/nexcode-acceptance.XXXXXX")
scratch=$(mktemp -d "${TMPDIR:-/tmp}/nexcode-checks.XXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
failure=0
blocked=0
record() {
  printf '%-10s %s\n' "$1" "$2" | tee -a "$report"
  case "$1" in FAIL) failure=1 ;; BLOCKED) blocked=1 ;; esac
}
check() {
  local label=$1 rc
  shift
  "$@" >"$scratch/check.out" 2>&1
  rc=$?
  case "$rc" in
    0) record PASS "$label" ;;
    3) record BLOCKED "$label" ;;
    *) record FAIL "$label" ;;
  esac
  return "$rc"
}
ubuntu_host() {
  [[ $(uname -m) = x86_64 ]] &&
    grep -Eq '^ID="?ubuntu"?$' /etc/os-release &&
    grep -Eq '^VERSION_ID="?26\.04"?$' /etc/os-release
}
has() { command -v "$1" >/dev/null; }
if ubuntu_host; then record PASS 'Target Ubuntu 26.04 x86_64'; else record BLOCKED 'Target Ubuntu 26.04 x86_64 (running portable checks where possible)'; fi
cores=$(getconf _NPROCESSORS_ONLN)
ram_mib=$(awk '/^MemTotal:/ { print int($2 / 1024) }' /proc/meminfo)
disk_mib=$(df -Pm . | awk 'NR==2 { print $4 }')
printf 'Host resources: %s CPUs; %s MiB RAM; %s MiB free disk\n' "$cores" "$ram_mib" "$disk_mib" | tee -a "$report"
if ((cores >= 2 && ram_mib >= 4096 && disk_mib >= 4096)); then record PASS 'Build resource floor'; else record BLOCKED 'Build resource floor'; fi
for tool in git rg cc pkg-config bwrap secret-tool; do
  if has "$tool"; then record PASS "Dependency: $tool"; else record BLOCKED "Dependency: $tool"; fi
done
if has rustc && has cargo && rustc --version | awk '{ split($2,v,"."); exit !(v[1]>1 || (v[1]==1 && v[2]>=92)) }'; then
  record PASS 'Rust >= 1.92'
  rust_ready=1
else
  record BLOCKED 'Rust >= 1.92'
  rust_ready=0
fi
if ! has node || [[ $(node -p 'process.version') != "v$(cat .nvmrc)" ]] || ! has npm; then
  record BLOCKED 'Pinned Node and npm'
  printf 'Report: %s\n' "$report"
  exit 3
fi
record PASS 'Pinned Node and npm'
if [[ ! -d node_modules || ! -d desktop/node_modules ]]; then
  record BLOCKED 'Run npm ci --ignore-scripts in root and desktop first'
  printf 'Report: %s\n' "$report"
  exit 3
fi
check 'Engine lint' npm run lint
check 'Engine type check' npm run typecheck
if check 'Engine build' npm run build; then
  check 'Engine integration, migration, broker, Git and recovery tests' npm test
  node dist/cli.js verify-local >"$scratch/host.json" 2>/dev/null
  if node --input-type=module - "$scratch/host.json" >"$scratch/host.tsv" <<'JS'
import { readFileSync } from 'node:fs'
const report = JSON.parse(readFileSync(process.argv[2], 'utf8'))
if (!Array.isArray(report.checks) || report.productionEnabled !== false) process.exit(1)
for (const { status, check } of report.checks) {
  if (['PASS', 'FAIL', 'BLOCKED', 'NOT TESTED'].includes(status) && /^[a-zA-Z -]+$/.test(check))
    console.log(status + '\t' + check)
}
JS
  then while IFS=$'\t' read -r status name; do record "$status" "$name"; done <"$scratch/host.tsv"
  else record FAIL 'Host diagnostic output'; fi
  check 'Disposable cgroup v2 service and application-broker containment' node scripts/verify-cgroup.mjs --broker
  mkdir -p "$scratch/fixture"
  for ((i=0;i<80;i++)); do printf 'export function acceptanceSample%d() {}\n' "$i" >"$scratch/fixture/item-$i.ts"; done
  for pass in cold repeat; do
    start=$(date +%s%3N)
    if node dist/cli.js --workspace "$scratch/fixture" --data-dir "$scratch/state" repo-context acceptance >"$scratch/index.json" 2>/dev/null; then
      end=$(date +%s%3N)
      record PASS "Index $pass: $((end-start)) ms on an 80-file synthetic fixture"
    else record FAIL "Index $pass benchmark"; fi
  done
else record 'NOT TESTED' 'Engine-dependent checks'; fi
check 'Desktop lint' npm --prefix desktop run lint
check 'Desktop type check' npm --prefix desktop run typecheck
check 'Desktop protocol tests' npm --prefix desktop test
check 'Desktop web build' npm --prefix desktop run build
if [[ -x ${NEXCODE_CHROMIUM:-} ]] || (
  cd desktop && PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 node --input-type=module -e '
  import {accessSync} from "node:fs"; import {chromium} from "@playwright/test";
  accessSync(chromium.executablePath());
  ' >/dev/null 2>&1
); then
  check 'Chromium integration' env PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 npm --prefix desktop run test:browser
else record BLOCKED 'Chromium: install Playwright Chromium or set NEXCODE_CHROMIUM'; fi
if ((rust_ready)) && pkg-config --exists webkit2gtk-4.1 gtk+-3.0; then
  if check 'Native Tauri debug build' npm --prefix desktop run tauri -- build --debug --no-bundle; then
    check 'Native Rust bridge tests' cargo test --locked --manifest-path desktop/src-tauri/Cargo.toml --features tauri/custom-protocol
  else record 'NOT TESTED' 'Native Rust bridge tests'; fi
else record BLOCKED 'Native Tauri build and Rust tests: Rust and WebKitGTK development packages required'; fi
if [[ -n ${NEXCODE_PACKAGE_DIR:-} ]]; then
  package_dir=$(realpath -- "$NEXCODE_PACKAGE_DIR")
  shopt -s nullglob
  mkdir "$scratch/packages"
  if [[ -z $package_dir || ! -d $package_dir ]]; then
    record FAIL 'Package directory is unavailable'
  elif check 'Private package snapshot' cp --reflink=auto --no-dereference -- \
    "$package_dir/SHA256SUMS" "$package_dir"/*.deb "$package_dir"/*.AppImage "$scratch/packages/"; then
    if check 'Complete package SHA-256 manifest' bash scripts/verify-package-manifest.sh "$scratch/packages"; then
      debs=("$scratch/packages"/*.deb)
      images=("$scratch/packages"/*.AppImage)
      if ((${#debs[@]} == 1)); then check 'Debian extraction and bundled engine' bash scripts/smoke-deb.sh "${debs[0]}"; else record BLOCKED 'Exactly one Debian package is required'; fi
      if ((${#images[@]} == 1)); then check 'AppImage extraction and bundled engine' bash scripts/smoke-appimage.sh "${images[0]}"; else record BLOCKED 'Exactly one AppImage is required'; fi
    else record 'NOT TESTED' 'Package execution: checksum verification failed'; fi
  fi
else record 'NOT TESTED' 'Package integrity and bundled engine (set NEXCODE_PACKAGE_DIR)'; fi
record 'NOT TESTED' 'Physical application-menu launch, first launch, restart and session recovery'
record 'NOT TESTED' 'Privileged install and uninstall on this host'
record 'NOT TESTED' 'Authorized live provider probe and physical desktop performance'
printf 'Report: %s\n' "$report"
if ((failure)); then exit 1; elif ((blocked)); then exit 3; fi
