#!/usr/bin/env bash
# Validate the complete manifest before opening any candidate package.
set -euo pipefail
cd -- "${1:?Usage: bash scripts/verify-package-manifest.sh DIRECTORY}"
test -f SHA256SUMS && test ! -L SHA256SUMS
test "$(stat -c %s SHA256SUMS)" -le 2048
declare -A listed=()
pattern='^([a-f0-9]{64})  ([A-Za-z0-9][A-Za-z0-9._-]*\.(deb|AppImage))$'
while IFS= read -r line || [[ -n $line ]]; do
  [[ $line =~ $pattern ]] || exit 1
  name=${BASH_REMATCH[2]}
  [[ ! -v 'listed[$name]' && -f $name && ! -L $name ]] || exit 1
  listed["$name"]=1
done < SHA256SUMS
shopt -s nullglob
packages=(*.deb *.AppImage)
((${#packages[@]} > 0 && ${#packages[@]} == ${#listed[@]}))
for name in "${packages[@]}"; do [[ -v 'listed[$name]' ]] || exit 1; done
sha256sum --check --strict -- SHA256SUMS
