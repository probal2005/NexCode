#!/usr/bin/env bash
set -euo pipefail
package=${1:?Usage: bash scripts/smoke-deb.sh PACKAGE.deb}
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
dpkg-deb -x "$package" "$scratch"
test "$(dpkg-deb --field "$package" Architecture)" = amd64
test -x "$scratch/usr/bin/nexcode-desktop"
test -f "$scratch/usr/share/applications/NexCode AI.desktop"
find "$scratch/usr/share/icons" -name 'nexcode-desktop.png' -print -quit | rg -q .
engine=$(find "$scratch/usr/lib" -path '*/engine/cli.js' -printf '%h\n')
test -x "$engine/node"
test -x "$engine/workspace-reader"
mkdir "$scratch/project"
printf 'CREATE TABLE package_smoke (id INTEGER);\n' > "$scratch/project/schema.sql"
# PATH deliberately has no entries. The chosen Node and the native reader must come from the package.
env -i PATH=/nonexistent "$engine/node" "$engine/cli.js" --workspace "$scratch/project" --data-dir "$scratch/state" \
  repo-context package_smoke > "$scratch/result.json"
env -i PATH=/nonexistent "$engine/node" --input-type=module -e '
  import assert from "node:assert/strict";
  import { readFileSync } from "node:fs";
  const report = JSON.parse(readFileSync(process.argv[1], "utf8"));
  assert.equal(report.indexed, 1);
  assert.equal(report.symbols[0]?.symbol, "package_smoke");
' "$scratch/result.json"
printf 'PASS: amd64 package metadata, launcher and bundled Node SQL index with no Node on PATH\n'
