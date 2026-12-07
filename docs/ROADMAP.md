# Roadmap and approval gates

## Phase 0 closeout

Documentation, isolated experiments, and the foundation decision are delivered. Live provider entitlements and Ubuntu security controls remain open. The decision is a conditional go for a mock-first, read-only Phase 1 after explicit approval. Credentialed inference and model-driven commands need their respective gates.

## Exact Phase 1 plan after approval

1. Initialize a TypeScript Node LTS CLI and a pinned test/build toolchain. Add CI, a versioned event schema, workspace identity, and exit status conventions.
2. Implement canonical turns and a deterministic mock adapter. Ship read-only plan mode with bounded search and file retrieval. Reject all write and shell requests at the broker.
3. Add transactional SQLite state, revision-aware context budgets, resumable checkpoints, and an explicit cancellation path. Prove restart, stale-state handling, and concurrent-workspace boundaries.
4. Implement the registry and strict eligibility filters with deterministic fixtures. Add the narrow Cloudflare and Groq adapter interfaces. Enable live tests only when the user confirms the account settings and free route eligibility. Compare tool reliability using identical fixtures.
5. After Ubuntu isolation passes, add scoped patch actions and bounded sandboxed test execution, audit events, workspace conflict detection, and review diffs. Keep command execution withheld where the probe fails.
6. Run acceptance tasks covering plan, inspect, edit, verify, cancel, recover, and review. Publish results internally for review before expanding features.

## Later phases

Prove routing and recovery on multiple providers. Then build the Tauri desktop, add local model onboarding, scoped GitHub/MCP integration, and signed Ubuntu packages. Consider ACP after the event protocol is stable. Size estimates are provisional. One developer might need 3–6 weeks for a mock-first and sandboxed CLI after prerequisites, 4–8 additional weeks for a usable desktop beta, and another 4–8 weeks for broader providers, hardening, and distribution. Model quality and Ubuntu compatibility are the largest schedule uncertainties.

## Phase 1 checkpoint

The mock-first CLI, bounded workspace tools, state machine, SQLite persistence, and offline candidate adapters are implemented. The exact next milestone is qualification at the provider and execution gates. Keep live routes disabled until Cloudflare Workers Free and a selected Groq account/model have documented no-overage behavior, data permissions, and authorized scoped credentials. Then run synthetic streaming and tool-loop tests and reconcile usage against the provider dashboard before enabling routing.

In parallel, run the documented namespace and Secret Service checks on Ubuntu 24.04. Follow with adversarial writable-in-isolation and process-tree cancellation tests, then design review of the descriptor-relative mutation boundary. Any downstream implementation should keep failed gates visible. Desktop and Phase 2 are outside current authorization.

## Phase 1B checkpoint

First obtain reviewer-approved synthetic account/model permits and run the fixed Cloudflare and Groq probes. Confirm dashboard usage, rate-limit behavior, and terms. Qualify separate workspace permits only after the synthetic path passes.

In parallel, run Ubuntu namespace, keyring, write-boundary, and descendant teardown acceptance. Then implement the native workspace mutation and durable edit journal backend against a disposable checkout and harden the existing read-only mount identity. Keep agent dispatch disabled until those acceptance tests pass. Desktop and Phase 2 remain outside this scope.

## Phase 1C activation gates

The native backend and journal run only in the disposable verification workflow and tests. Before exposing them to the agent, qualify the real Ubuntu filesystem, hostile concurrent reparenting and metadata behavior, vault retention policies, and persistence across host interruption. The backend does not promise atomic visibility for a batch across files. Same-workspace advisory locking only coordinates cooperating NexCode processes.

The terminal broker requires Bubblewrap with descriptor bind support and startup acceptance. Run the fixed diagnostics and the Ubuntu manual isolation checks before considering agent dispatch. Namespace process-tree containment, aggregate resource limits, and actual keyring persistence still need host verification.

In parallel, enroll a trusted independent issuer, obtain authenticated, short-lived synthetic permits for the exact accounts and models, and run the fixed probes. Authorize no workspace content until its separate privacy and no-overage evidence passes. Phase 2 and desktop development remain outside this milestone.

## Phase 2 checkpoint and Phase 3 recommendation

The offline multi-provider infrastructure is ready for review. Remaining release work includes obtaining verified account permits, authenticating and contract-testing additional adapters, proving local-only Ollama operation, and running the Ubuntu mutation, keyring, and sandbox acceptance checks. Keep release gates visible and keep production writes, commands, and unverified inference disabled.

After approval, Phase 3 should first stabilize the typed stdio contracts and their error and cancellation behavior. Build the desktop around the existing CLI subprocess with a separate, narrowly authorized credential and activation channel. Implement provider evidence, quota and routing views with mock fixtures before showing live states. Add packaging and Ubuntu integration tests after the CLI and credential boundaries pass. [Provider dashboard contract](PROVIDER_DASHBOARD_CONTRACT.md)

## Physical-host acceptance gate update

The Ubuntu 26.04.1 Phase 2 fixture results clear the initial headless compatibility check for the reported host. Next run `verify-local` on that host, capture per-check results, and complete the native Phase 3 graphical smoke test separately. Review aggregate limits and hostile mutation scenarios before considering production writes or command dispatch. Verify account/model no-overage and privacy terms before any separately approved synthetic probe. The individual issuer workflow prepares signed evidence and does not turn on a route. Phase 4 remains outside this work.

Phase 3 follow-up acceptance tracks the guided synthetic qualification and provider dashboard, live account verification, the outstanding native GUI checks, and aggregate cgroup isolation. Keep broader desktop activation and Phase 4 behind separate review.

## Phase 4 offline checkpoint

Bounded repository metadata retrieval, six mock task modes, disposable multi-file repair and rollback, provider retry diagnostics, desktop inspection, local Git history and extension manifest validation are implemented. Remaining Phase 4 work includes parser-backed cross-file references, more complete live capability measurements, native desktop acceptance, real approved command/test and edit flows after host qualification, and brokered MCP dispatch after its own security review.

Phase 5 candidate scope after Phase 4 review: qualify a live synthetic provider and native desktop build on the target laptop, measure representative workloads, and add a separately reviewed sandboxed edit-and-test pilot on disposable repositories. Plan signed packages and broader integrations only after those evidence gates pass.

The Phase 4 feature branch includes parser-backed retrieval, a built-in MCP inventory tool, approval-gated disposable Git operations and Linux test packaging. The Phase 5 release gate still requires target Ubuntu native installation and upgrade acceptance, aggregate cgroup evidence, a successful authorized synthetic provider probe, and review of the external MCP and real-workspace mutation boundaries. Keep those capabilities disabled during the packaging pilot.

## Phase 5 release candidate

The release candidate adds first-launch setup, SQL indexing, migration failure recovery, a delegated host diagnostics fixture, and Linux package CI. Release approval remains pending target Ubuntu native install and upgrade, aggregate isolation through the actual broker, and a successful separately authorized synthetic provider probe. Live providers, external MCP, and real-workspace mutations require their existing acceptance gates.

Phase 6 release approval requires a complete installation pilot on the target Ubuntu desktop, copied-state recovery, aggregate broker qualification beyond the fixed service fixture, and authorized live synthetic provider evidence. The branch and CI packages are candidates only.
