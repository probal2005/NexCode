#!/usr/bin/env bash
set -euo pipefail
package=$(realpath "${1:?Usage: bash scripts/smoke-appimage.sh PACKAGE.AppImage}")
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cp --reflink=auto -- "$package" "$scratch/candidate.AppImage"
chmod 700 "$scratch/candidate.AppImage"
(cd "$scratch" && ./candidate.AppImage --appimage-extract >/dev/null)
root="$scratch/squashfs-root"
test -e "$root/AppRun"
test -x "$root/usr/bin/nexcode-desktop"
find "$root" -name '*.desktop' -print -quit | rg -q .
find "$root" -name '*.png' -print -quit | rg -q .
engine=$(find "$root" -path '*/engine/cli.js' -printf '%h\n')
test -x "$engine/node"
test -x "$engine/workspace-reader"
mkdir "$scratch/project"
printf 'CREATE TABLE image_smoke (id INTEGER);\n' > "$scratch/project/schema.sql"
env -i PATH=/nonexistent "$engine/node" "$engine/cli.js" --workspace "$scratch/project" \
  --data-dir "$scratch/state" repo-context image_smoke > "$scratch/result.json"
env -i PATH=/nonexistent "$engine/node" --input-type=module -e '
  import assert from "node:assert/strict";
  import { readFileSync } from "node:fs";
  assert.equal(JSON.parse(readFileSync(process.argv[1],"utf8")).symbols[0]?.symbol,"image_smoke");
' "$scratch/result.json"
printf 'PASS: AppImage launcher, icon and bundled engine SQL indexing without Node on PATH\n'
