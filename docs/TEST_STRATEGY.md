# Test strategy

## Executed in Phase 0

From the repository root with Node 24:

```sh
node --test docs/phase-0/feasibility.test.ts
```

Ten tests passed on Node 24.22.3 in Debian 13 x86-64. Tests exercised synthetic SSE framing and truncation, partial text/tool events, schema validation, cancellation before dispatch, synthetic multi-turn read and fallback, Retry-After behavior, quota reservation and reconciliation, refusal of ineligible routes, fixture path controls, permission gating, environment filtering, and SQLite checkpoint reopening with FTS5. They use deterministic mock events and local synthetic data. No application code or live provider was exercised.

Linux namespace checks failed before entering the sandbox. Keyring probing failed at session D-Bus. Refer to [security](SECURITY.md) for reproducible Ubuntu checks. Fallback and quota tests are single-process and sequential. A real runner must handle concurrent reservations, clock changes, timeouts, incomplete usage, and persistent quotas.

## Next verification

- Record model ID, route, account class, capability, queue time, finish reason, usage, and evidence version for each approved live test. Send synthetic prompts and tool payloads. Verify streaming, complete structured tool calls, multi-turn tool responses, cancellation, and actual account usage. Keep live tests opt-in and gated on verified free entitlement.
- Build byte-level golden fixtures for SSE framing, split UTF-8 chunks, fragmented JSON, errors, and truncated streams. Verify cancellation closes the network stream and terminal cancellation stops process descendants.
- Test path race and approval boundaries, malformed registry updates, stale evidence, rollback protection, quota races, and failure during edits.
- Evaluate a fixed set of benign multi-file tasks across providers with known acceptance tests. Report completed tasks, regressions, intervention count, latency, use per successful task, and skipped or unrun checks separately.
- Qualify the eventual packaged headless agent on an 8 GB Ubuntu laptop. Measure peak RSS, index size, CPU and latency on small and representative repositories, both idle and during project tests. Qualify the desktop separately.

## Phase 1 execution

On Debian 13 x86-64 with Node 24.22.3, the TypeScript and native build, ESLint, TypeScript type check, and Node test runner completed successfully. **20 tests passed**, including ten retained Phase 0 tests and ten new Phase 1 tests. Provider events use deterministic mocks or injected offline HTTP responses. Local integration exercised the built CLI and JSON-RPC, the descriptor-pinned reader, ripgrep, staged and worktree Git evidence, SQLite recovery after cancellation and process kill, and FTS5 memory.

The Ubuntu CI workflow is supplied for future execution. No hosted CI, live inference, keyring persistence, or successful namespace isolation has been verified. Additional release checks include concurrent workspace and Git metadata changes, resource ceilings on an 8 GB laptop, provider-specific contract recordings, and Ubuntu sandbox and keyring qualification.

## Phase 1B execution

All 32 tests passed, including the 20 baseline tests. New coverage exercises signed qualification and refusals, credential protection, provider auth failure and offline model discovery, streaming fallback retaining tool context, durable quota/cooldown, synthetic scope validation, overlay conflicts and rollback, sandbox fail-closed behavior, benign child cancellation, synthetic repair, doctor, and concurrent workspace path swaps.

The host environment executed ordinary unit and local integration tests, injected HTTP fixtures, and a pseudo-terminal credential smoke check. Hosted CI and live APIs did not run. Bubblewrap installation was detected, while namespace startup and Secret Service reachability were blocked. The successful root-scoped reads do not qualify host writes.

## Phase 1C execution

The complete local suite passed 40 tests. New filesystem cases cover file creation and nested directories, mode preservation, scoped patching, deletion recovery, traversal and symlink refusal, stale edit and rollback conflicts, preservation of a competing create, and real process kills after park and publish. In both interruption cases the journal reopened, resumed and rolled back. Separate tests use an injected Secret Service process, a fake Bubblewrap launcher, and a second SQLite connection revoking an issuer before dispatch.

Run `node dist/cli.js verify-edits` for the end-to-end disposable mock workflow. It reached the actual native edit backend, deliberately failed its first fixture check, reopened the journal, applied a repair, and rolled both changes back. Run `node dist/cli.js verify-sandbox` for host acceptance of its fixed fixture. It returned BLOCKED on cloud UID mapping with exit status 3. Hosted CI, live API tests, namespace acceptance, and real keyring operations did not run.

## Phase 2 execution

The pre-change suite passed 40 tests. The final lint, type check, and build passed, and all 49 tests passed. The added suite covers discovery extraction and redirect controls, signature/expiry/revocation/rollback handling, compatible and native contract fixtures, atomic shared quotas and once-only reconciliation, hard eligibility and safe fallback, compacted tool pairing, a reproducible benchmark and protocol smoke, and native parent replacement recovery. Public source fetches are discovery integration only. No live model, hosted CI, Ubuntu namespace containment, or real keyring check ran. See [benchmark measurements](PROVIDER_DASHBOARD_CONTRACT.md#benchmark) and [discovery results](PROVIDER_DISCOVERY.md#6-december-2026-discovery-run).

## Physical Ubuntu follow-up

The owner reported 49/49 Phase 2 tests plus passing native-edit, sandbox fixture and synthetic Secret Service checks on Ubuntu 26.04.1. See [the compatibility record](UBUNTU_ACCEPTANCE.md) for the exact commit and host. Do not combine those results with later cloud test counts.

Run `node dist/cli.js verify-local` for the separate disposable follow-up. It expects to observe a sandbox shell in its own session and a child before cancellation, then uses PID and start time to check if either remains live. Resource verification reads the broker-imposed per-process values from procfs. A fixed test exercises a writable descriptor mount and attempts a symlink write to an excluded host sentinel. The mutation fixture attempts both publish and rollback after parent replacement and checks that outside and recovery data are preserved. The Secret Service check uses the same NexCode keyring adapter as interactive chat. Signed-issuer regression coverage verifies offline signing, synthetic scope and exclusive output creation independently of real provider credentials.

The patched cloud build passed 50 engine tests, three desktop protocol/engine tests, two Rust bridge tests, and one Chromium integration scenario. Clean root and desktop installs, lint, type checks, frontend production build and the Tauri debug build passed. The cloud `verify-local` exited 3 after passing native conflict protection and reporting the Secret Service and sandbox checks blocked.

The Phase 3 follow-up tests encrypted issuer reuse, exclusive creation, permit expiry and revocation, credential exclusion, exact Cloudflare ID lookup, absent-model refusal, fixed synthetic payloads, token reconciliation, cancellation and the three-request ceiling using an injected transport. The Chromium workbench test checks the provider setup handoff and absence of credential entry in the renderer. Physical host and live results are recorded separately in [Ubuntu acceptance](UBUNTU_ACCEPTANCE.md).
