# Phase 0 completion report

**Recommendation:** Conditional go for a mock-first read-only CLI after explicit Phase 1 approval. Hold live strict-mode routing until free account and model entitlements are verified, and hold autonomous shell execution until the Ubuntu isolation probe passes.

1. **Architecture.** TypeScript/Node 24 engine, scoped tool broker, strict routing, SQLite/FTS5, and OS Secret Service. Tauri/React comes after engine acceptance. [Architecture](ARCHITECTURE.md)
2. **Foundation.** Owned engine with thin adapters, Codex as a design reference, and Pi to revisit after comparable wire tests. Manifest inspection supports footprint comparisons. Upstream libraries were not installed or tested. [Evaluation](FOUNDATION_EVALUATION.md)
3. **First two provider candidates.** Cloudflare Workers AI on Workers Free and Groq, conditional on account eligibility and tool behavior. Use Gemini as the first native alternative if its terms meet workspace needs. [Provider research](PROVIDER_RESEARCH.md)
4. **Inventory.** Cloudflare's daily free allocation is documented, with account and model still unverified. Groq, Gemini, Cerebras, OpenRouter, NVIDIA, Mistral and SambaNova are candidates. No trial entitlement verified. Hugging Face hosted inference is paid on free accounts per the inspected official source. Ollama is an optional local route.
5. **Experiments.** Ten mock and local integration tests passed. Zero live provider tests. SQLite 3.54.1 with FTS5 exercised. [Test strategy](TEST_STRATEGY.md)
6. **Security.** Application-level fixtures passed. Namespace setup failed at UID mapping, and the shell could not connect to the session bus for keyring verification. Production path protection and sandbox boundaries need Ubuntu qualification. [Security](SECURITY.md)
7. **Hardware.** Cloud tests used Debian 13 x86-64 with Node 24.22.3 on an AMD EPYC host. There was no constrained laptop, packaged desktop, or local model benchmark. Cloud inference removes the GPU requirement for the agent itself. Verify on an ordinary Ubuntu laptop with 8 GB RAM before claiming supported performance.
8. **Complexity.** One-developer estimate is 3–6 weeks for a mock-first and sandboxed CLI after prerequisites, with desktop and distribution work following. Estimates are planning ranges. [Roadmap](ROADMAP.md)
9. **Manual actions.** For live qualification, verify eligible free-plan details in your own Cloudflare and Groq accounts and provide scoped credentials through a supported secret store. Never paste keys into chat. Run the sandbox and Secret Service checks in an Ubuntu desktop session or provide access to a suitable disposable Ubuntu VM. Review source-data policies before authorizing real repository prompts.
10. **Blockers.** Cloud proxy blocked provider documentation hosts, so unverified terms and limits remain pending. No supplied provider credentials. Cloud sandbox and desktop keyring checks could not complete.
11. **Phase 1 plan.** Ordered implementation steps and gates are recorded in [the roadmap](ROADMAP.md).
12. **Approval.** Phase 0 work ends with this report. Phase 1 requires explicit approval. No deployment, paid service, dependency installation, or remote repository change occurred.

# Phase 1 checkpoint

The approved mock-first read-only milestone is implemented. Added the CLI and event protocol, bounded repository evidence, scoped file reads, ripgrep search, read-only Git status and diffs, multi-turn mock plans, SQLite checkpoints and memory, and offline Cloudflare/Groq adapters. The working tree contains source, native helper, automated tests, package lock, and CI workflow. No changes were pushed.

Commands used for setup and verification include `npm install --ignore-scripts --no-audit --no-fund` to create the lockfile, `npm run lint`, `npm run typecheck`, `npm run build`, and `npm test`. All final checks passed. The suite ran 20 tests, with zero live provider requests. See [README](../README.md) for local CLI instructions.

Stopped at the approved gates. Inference needs account, privacy, model and no-overage verification with securely supplied credentials. Ubuntu must pass namespace and keyring checks. Phase 1 does not yet include signed catalog publication, provider-specific persistent quota accounting, symbol-level mapping, or complete Git worktree status coverage. Terminal and edit execution remain unavailable. [Roadmap](ROADMAP.md) · [Security](SECURITY.md)

# Phase 1B checkpoint

Implemented conditional Cloudflare/Groq chat integration and session-only credential onboarding, signed zero-cost qualification, offline credential/model/tool-loop checks, persistent account quotas and cooldown, route fallback, a doctor command, an approved edit overlay with rollback, and a deterministic coding rehearsal. Prepared the gated Bubblewrap command broker and reproduced the cloud namespace failure. See [Ubuntu setup](UBUNTU_SETUP.md) for qualification and local operation.

Final lint, type checking, build, and all 32 tests passed. A separate pseudo-terminal check confirmed hidden credential input and a clean state database. Real credentials and signed account evidence are still required for live validation. Doctor reported blocked sandbox startup and Secret Service, so agent-controlled host edits and command dispatch remain disabled. The overlay has no host persistence or write backend. No desktop, deployment, or remote repository operation occurred.

# Phase 1C checkpoint

The initial checkout audit found no Phase 1C code or tests and an unborn Git branch. Phase 1C added the native write backend, durable edit batches, recovery and rollback, pinned sandbox mounts, an issuer registry with revocation and offline permit inspection, opt-in Secret Service commands, and disposable end-to-end verification.

Lint, TypeScript checking, the native/TypeScript build, and 40 tests passed. Eight new tests include genuine process kills at the park and publish boundaries, durable recovery, concurrent create protection, issuer revocation across connections, and injected keyring and sandbox checks. `verify-edits` passed using a disposable workspace. `verify-sandbox` stopped at the cloud UID mapping failure before dispatching the fixture. No live provider, real OS keyring round trip, namespace acceptance, or hosted CI run occurred.

Phase 1C is implemented and validated within the available offline and disposable scope. Release activation remains pending. Agent writes, arbitrary terminal dispatch, and unqualified inference stay disabled. See [remaining acceptance gates](ROADMAP.md#phase-1c-activation-gates).

# Phase 2 checkpoint

The pre-change verification passed all 40 baseline tests on the existing unborn Git branch. Phase 2 added manual public-source discovery and proposals, signed registry history and revocation, nine offline-tested provider contracts including Cloudflare/Groq, task-aware routing with explanations, granular shared quota accounting, context fitting, benchmark history, and versioned CLI/RPC provider management. The new native parent check and integration fixture exercise an interrupted edit followed by a symlink replacement.

Discovery fetched 11 public sources and recorded 20 distinct candidates. The synthetic benchmark passed seven cases and reduced its fixture context from 2,544 to 700 bytes. Neither result assigns live model scores or verifies free account eligibility. Final lint, type checking, build and all 49 tests passed. CLI/RPC smokes and disposable native verification passed. [Test strategy](TEST_STRATEGY.md) Production activation remains gated. The cloud sandbox still fails UID mapping and lacks a usable Secret Service session. No live inference, hosted CI, repository commit, push, deployment, desktop work, or Phase 3 implementation occurred.

# Phase 3 desktop checkpoint

Branch `phase-3/desktop` starts at GitHub `main` commit `3b257d674c30b62ba21734424d02051ae38b182d`. The Tauri 2 workbench, React frontend, versioned stdio client, and a narrow Rust bridge are implemented. Engine additions expose fixed diagnostics, connection-scoped disposable approval rehearsal, and scoped session title metadata without adding execution, workspace mutation, credential, or live activation commands.

The existing 49 engine tests and three new desktop protocol/engine tests passed. Chromium integration exercised actual stdio, Git content and diffs, mock output, sandbox diagnostics, approvals in an in-memory fixture, and reconnect to SQLite session history. Chromium screenshots are separate from native verification. No branch push, merge, release or deployment. [Desktop runbook](DESKTOP.md)

The native Tauri debug build with embedded frontend assets passed and both Rust bridge tests passed, including the native subprocess exchange with the staged engine. The graphical Xvfb launch was blocked by the missing WebKitGTK network process at its system path. GitHub reported the baseline Headless checks workflow completed successfully.

## Physical Ubuntu Phase 2 acceptance and Phase 3 follow-up

Received separate owner-reported physical-host results for Phase 2 commit `3b257d6`. Ubuntu 26.04.1 passed all 49 original tests and the reported native mutation, read-only sandbox and Secret Service fixtures. Full process isolation, live provider qualification and the Phase 3 graphical window were not included. [Physical host record](UBUNTU_ACCEPTANCE.md)

The Phase 3 branch now includes a local acceptance command, an offline Ed25519 permit signer, and a Security panel pointing users to exact host checks. Updated the audited lint dependencies without using a force fix. The original execution gates remain in place. [Commands and individual issuer workflow](UBUNTU_SETUP.md#physical-ubuntu-follow-up)

Cloud follow-up reproduced the seven headless npm audit findings and found two additional desktop tooling findings. The updated root and desktop audits each reported zero. The cloud acceptance command passed the reparented mutation conflict fixture and reported the actual NexCode Secret Service and three namespace-dependent checks blocked. Aggregate resource isolation and live qualification remain not tested.

## Phase 3 qualification follow-up

The project owner confirmed the Phase 3 checkpoint's automated tests and partial native graphical acceptance on Ubuntu 26.04.1. The guided terminal flow can reuse or create an encrypted issuer, verify or create an exact-model synthetic permit, run a confirmed and quota-limited probe, and optionally save credentials to Secret Service. The desktop panel guides setup and displays public issuer status and account quota. Cloudflare discovery now filters by the permitted model and distinguishes model names from catalog UUIDs.

Live inference remains pending on the physical account. The owner has signed an offline Qwen permit and confirmed account-side Workers Free and synthetic processing terms. Exact account visibility and compatible streaming tool calls still require the authorized synthetic probe. Production mutation, terminal execution, and desktop live activation remain gated. [Ubuntu record](UBUNTU_ACCEPTANCE.md) · [Onboarding](PROVIDER_ONBOARDING.md)

Cloud follow-up verification passed engine and desktop lint, typecheck, builds, 52 engine tests, 3 desktop Node tests, 2 Rust bridge tests, and 1 Chromium test. A separate terminal smoke with synthetic inputs confirmed hidden entry, private permit output, and exit from qualification before network approval. The npm audits reported zero vulnerabilities. RustSec reported the existing unmaintained chrono 0.4.45 advisory. The cloud Bubblewrap UID map and Secret Service blockers persisted. This build did not establish native GUI or live provider acceptance.

## Phase 4 offline checkpoint

Created `phase-4/agent-intelligence` from verified Phase 3 commit `17a7953d44b0c2a334208802da6053838c07846f`. The baseline engine suite passed 52 tests and the hosted Phase 3 Headless checks run succeeded. This phase adds bounded repository metadata and FTS5 retrieval, persisted mock modes and dependency outlines, disposable multi-file repair and rollback, local Git history, desktop tabs and split diffs, and declaration-only extension inspection. Auth diagnostics distinguish HTTP 401 and 403. A quota refusal reports the remaining wait without changing the ledger.

One cloud run on this checkout measured 40 ms to the first RPC response and 35,968 KiB resident for the ready idle Node RPC process. Fresh context retrieval took 128 ms across 59 indexed files and cached extraction took 111 ms with 59 reused. A three-step mock review took 144 ms. Context retrieval included bounded safe reads in both samples. These single-run measurements do not establish latency or desktop memory on the target laptop.

The account owner reported a Cloudflare authentication failure and a later local quota refusal. No new provider requests were made. Aggregate resource isolation is pending on a delegated cgroup v2 host. The cloud cgroup mount is read-only, and Bubblewrap UID mapping and Secret Service still block host checks here. [Acceptance](PHASE4_ACCEPTANCE.md) · [Cloudflare retry](PROVIDER_ONBOARDING.md#retry-after-an-authentication-failure)

### Phase 4 feature-branch verification

Added pinned syntax parsers, candidate cross-file calls, Git-staged file ranking, mode-specific read-tool permissions, a built-in MCP inspection and inventory broker, a disposable Git approval fixture, and checksum-pinned Linux runtime packaging. A new schema migration test preserves existing sessions and quota counters. The latest cloud sample measured 44 ms to the first RPC and 37,008 KiB idle engine RSS. Cold parser-backed retrieval sampled 59 files in 5.65 s, warm retrieval reused 59 files in 136 ms, and mock review completed four turns in 254 ms. Cold grammar initialization adds startup cost. These are single cloud samples.

The amd64 Debian debug package was extracted and its bundled Node runtime parsed a TypeScript fixture without Node on PATH. AppImage packaging is configured, but linuxdeploy failed in the cloud even after a FUSE-free retry. Native application launch and installed-runtime acceptance remain pending on target Ubuntu. [Installation and upgrade](LINUX_PACKAGING.md)

## Phase 5 release candidate

Branched from verified Phase 4 commit `81480af012b0c5db89358019cdaf7fcaf93ec431`. Added first launch with native workspace selection and real engine diagnostics, SQLite dialect indexing, safe migration failure diagnostics and a bounded native edit-lock wait for crash recovery. Added a disposable cgroup v2 user-systemd check and Linux package CI. The cloud cannot reach the user systemd manager or qualify aggregate isolation. No production capability was enabled.

The Debian debug build passed its extraction smoke, including SQL indexing with its pinned bundled engine and a PATH with no Node runtime. First launch and reconnect passed in Chromium against the real local engine. Native installation and GUI acceptance remain pending on the target Ubuntu desktop. [Acceptance](PHASE5_ACCEPTANCE.md)

## Phase 6 installation and acceptance

Added `npm run verify:ubuntu` for private status reporting, build and integration tests, synthetic index timings, host security fixtures and package smoke checks. The cgroup service fixture now invokes the actual sandbox broker on fixed disposable tasks. Ubuntu packaging CI installs and removes the Debian package on the disposable runner and extract-tests both formats with no Node on PATH. No production dispatch or live provider gate was opened. [Installation pilot](PHASE6_ACCEPTANCE.md)

### Final acceptance follow-up

The consolidated `verify:final` runner records source ancestry, Ubuntu automation, package integrity and pending physical checks in a private report. Package verification binds every candidate to the checksum manifest before smoke testing. The fixed cgroup workload now checks CPU throttling and process-count enforcement with the actual sandbox broker where a user systemd manager is available.

The owner confirmed the Phase 6 host fixtures on Ubuntu 26.04, including Secret Service, Bubblewrap and the disposable broker cgroup fixture. Fixed an invalid negative indexing duration caused by using wall-clock timestamps. The acceptance runner now measures the whole indexing command with a monotonic clock and rejects invalid durations. Package checks await the extracted archive. [Physical Ubuntu evidence](PHASE6_ACCEPTANCE.md#physical-ubuntu-2604-acceptance-evidence)
