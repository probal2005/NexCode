#!/usr/bin/env bash
set -uo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." || exit 1
report=$(mktemp "${TMPDIR:-/tmp}/nexcode-final.XXXXXX") || exit 1
failure=0
blocked=0
record() {
  printf '%-10s %s\n' "$1" "$2" | tee -a "$report"
  case "$1" in FAIL) failure=1 ;; BLOCKED) blocked=1 ;; esac
}
baseline=2453c0999df12d0564dea9e4b1fd492dc31a1e03
if head=$(git rev-parse --verify HEAD 2>/dev/null) && git merge-base --is-ancestor "$baseline" "$head" 2>/dev/null; then
  record PASS "Phase 6 source ancestry ($head)"
else
  record FAIL 'Phase 6 source ancestry: verified baseline missing'
  printf 'Final acceptance report: %s\n' "$report"
  exit 1
fi
if [[ -z $(git status --porcelain) ]]; then
  record PASS 'Clean source checkout'
else
  record BLOCKED 'Source checkout has local changes; results are development evidence'
fi
if [[ -z ${NEXCODE_PACKAGE_DIR:-} ]]; then
  record BLOCKED 'Both test packages and SHA256SUMS are required for final package acceptance'
fi

bash scripts/ubuntu-acceptance.sh | tee -a "$report"
status=${PIPESTATUS[0]}
if ((status == 1)); then failure=1
elif ((status == 3)); then blocked=1
elif ((status != 0)); then record FAIL 'Ubuntu acceptance process did not complete'
fi

record 'NOT TESTED' 'Physical Ubuntu package launch, restart, keyboard access and native performance'
record 'NOT TESTED' 'Private Phase 3 state upgrade and recovery on the target laptop'
record 'NOT TESTED' 'Live Cloudflare quota, account eligibility, synthetic authorization and reconciliation'
printf '\nInstalled-app checklist: docs/PHASE6_ACCEPTANCE.md#finish-physical-acceptance\n' | tee -a "$report"
printf 'Account qualification: docs/PROVIDER_ONBOARDING.md#retry-after-an-authentication-failure\n' | tee -a "$report"
printf 'Final acceptance report: %s\n' "$report"
if ((failure)); then exit 1; elif ((blocked)); then exit 3; fi
