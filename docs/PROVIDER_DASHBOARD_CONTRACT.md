# Provider dashboard protocol and benchmark

The Phase 2 JSON-RPC methods use the existing newline-delimited stdio transport and versioned events. Each operation has explicit parameters. Show signed catalog metadata, volatile account state, quota estimates and measured observations as distinct fields. Do not surface key material through generic RPC arguments or logs.

| Methods | Result |
| --- | --- |
| `v2.providers.catalog`, `v2.providers.inspect`, `v2.providers.models` | Built-in identity, signed metadata status and model rows. Inspection and models take `id`. |
| `v2.providers.discover`, `v2.providers.discoveryHistory` | Optional approved `source`, candidate provenance and metadata-review proposals |
| `v2.registry.install`, `v2.registry.history` | Signature-validated `envelope` installation and version audit |
| `v2.providers.quotas` | Account requests, cooldown, granular windows, estimated reservations and reported token totals |
| `v2.routing.explain`, `v2.routing.history` | `goal` and optional complete `weights`, plus recorded route decisions |
| `v2.benchmark`, `v2.benchmark.history` | Synthetic report generation and bounded report history |

Credential onboarding, permit checking, model preference and activation use the existing interactive CLI session. The RPC management API intentionally has no credential-bearing requests or live activation method. Desktop work should add a separately authorized broker boundary for those operations with secret-free DTOs and approvals. Use the current CLI subprocess protocol first, then build a provider dashboard with visible provenance, quota reset and pause reasons. Run UI integration tests against synthetic data and keep live and command gates in the backend. Desktop work has not begun.

## Benchmark

Run `nexcode benchmark` and inspect `benchmark-history`. The current suite is deterministic with fixed synthetic fixtures. It checks repository understanding, test and documentation planning, review, symbol retrieval, context retention, and a mock bug-repair scenario that exercises native edit and rollback in a disposable workspace. On the recorded run it passed **7 of 7** cases across 15 mock requests. Five cases made mock requests, or one successful request-consuming case per three mock requests. The compaction fixture sent **700 bytes from 2,544 bytes**, including its policy and truncation marker. The suite records mock requests, repair count and approval checkpoints. Live latency, token consumption, quota efficiency, user intervention, regression rates on real tasks, and model quality remain unmeasured. Add model-generated code/test tasks and held-out expected outputs before comparing live models.

## Phase 3 desktop consumer

The Provider panel uses catalog, models, quotas and routing history through the fixed Tauri bridge. The selector inspects reviewed model metadata. Credentials, live activation and registry installation remain in the qualified CLI rather than webview commands. See [the desktop runbook](DESKTOP.md).
