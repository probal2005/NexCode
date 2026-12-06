# Proposed architecture

The recommended foundation is a dedicated TypeScript engine on a pinned Node.js LTS, a headless CLI, a versioned JSON-RPC stdio protocol, and SQLite for local state. A later Tauri 2 and React desktop launches the packaged engine as an unprivileged sidecar. Renderer capabilities should be limited to typed UI commands and events. No hosted NexCode service is required.

| Component | Responsibility |
| --- | --- |
| Engine | Plan, execute, validate, pause, and review. Serialize workspace mutations. Track deadlines, action caps, and user approvals. |
| Workspace access | Root-bound search and reads, Git status and diff, patch preconditions and workspace journal. Use ripgrep and lexical retrieval first. |
| Provider gateway | Canonical messages, native streaming codecs, structured tool results, cancellation, quota reservations, credential resolution, and route selection. |
| Persistence | Versioned SQLite events, per-session checkpoints, document provenance, FTS5 retrieval. Keep API credentials outside SQLite. |
| Tool broker | Enforce privileges independently of model instructions. All terminal, filesystem, MCP, and remote actions use explicit policies. |
| Linux runner | Namespace-based isolation with explicit mounts, minimal child environment, no default network, resource limits, and process-tree cancellation. |

Intake records the Git revision and existing edits. Read-only planning searches files and symbols, then fetches only relevant snippets. Execute mode validates complete tool calls and journals intent before changes and completion after changes. Verification runs focused project checks. Recovery reconciles unresolved actions against actual state before retry. Review shows conflicts, diffs, and check outcomes. Push and pull-request creation require their own user action.

At a provider switch, rebuild context from the task goal, user policy, stable tool results, touched files, and pending work. Preserve evidence references when compacting. Native provider handles, reasoning traces, and cache state are provider-specific. If another provider is disallowed for the data, pause. Project memory should be local, inspectable, deletable, and invalidated when source references become stale.

Node 24.22.3 and SQLite 3.54.1 with FTS5 were exercised in cloud. The Tauri stack, namespace runner, and OS keyring remain provisional. See [security](SECURITY.md) and [test strategy](TEST_STRATEGY.md).

## Phase 1 implementation

The headless package contains a typed state machine, version 1 events, newline-delimited JSON-RPC, a read-only broker, a deterministic provider, and SQLite schema version 1. The CLI wraps the engine and owns request parsing and cancellation. Project memory is user-managed and searchable through FTS5. It is kept separate from prompt construction so saved notes do not silently change instructions. Workspace identity for persisted records is the canonical root path.

Reads use the bundled Linux `openat2` helper with an inherited root descriptor. Search feeds bounded, already-scoped content to ripgrep through stdin. Git plumbing reports staged and bounded worktree evidence without executing worktree text conversion or diff drivers. The workspace mapping is lexical and bounded. It does not yet provide symbol-level indexing or complete Git status parity.

The provider interface carries canonical messages, tool results, stream events, discovered model metadata, and usage. Mock routes exercise authorization, quotas, cooldown, and fallback. The Cloudflare and Groq candidate transport is injected for offline verification. The router only accepts mock providers today. The signed discovery catalog, actual account binding, provider-specific quota units, and persistent billing accounting still need live qualification work.

State and tool journal updates are transactional using a version check. Recovery can retry an unresolved read. It does not replay completed journal entries. The controlled execution interface is separate and is not registered by the read broker.

## Phase 1B extension

The chat CLI owns session-only credentials and explicit provider activation. A trusted Ed25519 issuer binds evidence to the provider, account, exact credential digest, workspace, model, proof expiry, and privacy scope. The transport checks the grant before every request, fixes endpoint and redirect policy, reserves a persistent request first, normalizes errors, and handles cancellation and retry cooldown. Synthetic qualification permits only model discovery and a fixed two-turn tool fixture. A separate workspace permit is required to send repository evidence. The router preserves canonical messages when falling back, and persisted qualified sessions cannot silently resume as mocks. SQLite schema versions 2 and 3 add account request windows and reported-token telemetry.

The edit overlay stages in-memory batches with exact hunk application, digest-bound approval, conflict detection, and an operation journal that supports rollback. It underpins the synthetic coding rehearsal. The separate command broker prepares Bubblewrap, a restricted environment, approval, limits, output capture, and cancellation. There is no host edit backend or command dispatch through the agent. The doctor command checks host readiness independently of both live credentials and execution activation.

## Phase 1C native mutations and trust

A separate mutation coordinator validates exact previews and uses SQLite schema version 4 to persist each batch before side effects. It binds operations to the canonical workspace and directory inode, records the progress cursor and staged inode, serializes cooperating writers with a workspace vault lock, and reconciles visible names with recovery slots. The C helper uses descriptor-scoped parent resolution, anonymous staging, no-replace renames and directory sync. Replaced and deleted originals are retained under a private workspace vault for rollback. The public agent broker remains read-only.

The sandbox broker now binds an inherited directory descriptor. Command approval records the workspace inode, and the broker rejects a changed root before dispatch. Diagnostics and the fixed disposable security fixture are separate from the normal agent.

Trusted Ed25519 public keys are enrolled and listed by fingerprint in the private state store. Revocation is checked at route validation and before requests. Rotation uses a different trusted key and new signed permits. The Secret Service adapter is explicit opt-in, uses workspace/provider attributes, and passes secret values only through child pipes. SQLite stores public trust and file recovery metadata, not provider credentials.

## Phase 2 infrastructure

A credential-free discovery scan feeds review proposals. Signed metadata is installed separately into SQLite, with version and revocation enforcement. Route selection checks catalog and account eligibility before ranking. The transport reserves all quota windows in one transaction; provider-reported usage reconciles once. The read-only agent fits canonical history per provider and records compact summaries and route decisions. Benchmark and provider-management methods expose typed data for later clients. [Discovery](PROVIDER_DISCOVERY.md) · [Adapters](ADAPTER_DEVELOPMENT.md) · [Routing](ROUTING_AND_QUOTAS.md) · [RPC](PROVIDER_DASHBOARD_CONTRACT.md)

## Phase 3 desktop client

The Tauri 2 process owns a generation-scoped, framed stdio connection to the same headless engine. The React client is a typed presenter for workspace data, agent events, provider metadata and diagnostics. It does not route inference. The bridge allows the existing read-only RPCs plus fixed diagnostics and a connection-scoped in-memory rehearsal. Credentials, general commands and workspace writes remain outside the bridge. [Desktop architecture and verification](DESKTOP.md)

## Phase 4 offline workbench

```mermaid
flowchart LR
  Desktop[Tauri workbench] --> Bridge[Allowlisted Rust IPC]
  Bridge --> Engine[Versioned stdio engine]
  CLI[CLI] --> Engine
  Engine --> Agent[Bounded mock task loop]
  Agent --> Broker[Read-only tool broker]
  Broker --> Native[Descriptor-bound workspace reader]
  Broker --> Index[Bounded symbol and import extraction]
  Index --> SQLite[Private SQLite FTS5 and task checkpoints]
  Agent --> SQLite
  Engine --> Rehearsal[Disposable approval and rollback overlay]
  CLI --> Wizard[Separate qualification wizard]
  Wizard --> Gate[Signed permit and quota ledger]
```

Phase 4 modes select a task outline with prerequisite steps and stored mode metadata. Every mode uses the same read-only broker. Structured outlines are templates. A completed mock response verifies the task state and read evidence, and implies neither implementation nor test success. The index retains file names, content hashes, lightweight symbol and relative-import metadata in the private data directory. It reads at most 60 candidate files per request, reuses unchanged extraction, and returns bounded matches and edges. It does not store file bodies in FTS. Import and symbol extraction are heuristic. Index reuse still requires descriptor-safe reads to verify content hashes.

Manifests inspected with `extension-inspect` are protected, user-selected files outside the workspace. The declaration supports typed scalar parameters, explicit capability requests and six extension kinds. Inspection has no executable configuration, connection establishment, or capability grant. A future connector needs a separate trusted grant store, brokered request validation, expiry and revocation, execution isolation, and redacted audit events before dispatch.

The repository index now uses pinned Tree-sitter WASM grammars for JS/TS, JSX/TSX, Python, Java, C/C++, Rust, Go, HTML, and CSS. Git-staged paths receive a bounded ranking boost. Import edges and candidate cross-file calls are built within the index sample. SQL, Markdown, JSON and TOML currently receive path and language metadata. The resolver is syntax-based and does not perform type checking or full compiler/module resolution. The syntax-version hash forces re-extraction after the parser upgrade while preserving existing user state.

The built-in MCP broker lists and calls one fixed workspace inventory tool under the native read policy. Inputs are schema-checked, cancellation and timeouts are bounded, returned data is marked untrusted, and audits contain operation metadata only. External transport and process launch require a separate brokered connector. Debian and AppImage packaging configuration stages the pinned Node runtime and supported parser assets inside the application's resources.
