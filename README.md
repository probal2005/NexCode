# NexCode AI

NexCode is a Linux-first coding agent under development. The Phase 1 CLI maps a workspace, reads evidence, generates a deterministic mock plan, and can resume from local checkpoints. The tool broker permits only read-only workspace operations. Network inference, agent edits, and autonomous commands are gated.

## Run locally

Use Linux with `openat2` support (Linux 5.6 or later), a mounted procfs, Node.js 24.22.3, npm, a C compiler with Linux UAPI headers, Git, and ripgrep. On Ubuntu 24.04 the packages for the build and workspace tools are `build-essential`, `linux-libc-dev`, `git`, and `ripgrep`. Install and select Node using the version recorded in `.nvmrc`.

```sh
npm ci --ignore-scripts
npm run build
node dist/cli.js --help
node dist/cli.js --workspace . map 'Locate tests and provider routing'
node dist/cli.js --workspace . search 'zero-cost'
node dist/cli.js --workspace . --events plan 'Review the provider routing design'
```

Set `--workspace DIR` to select the repository or folder. `inventory`, `read PATH`, `search QUERY`, `map GOAL`, `git`, `diff PATH` (staged), and `diff-worktree PATH` (bounded tracked text) perform direct inspection. Git inspection currently expects a regular `.git` directory at the selected root and reports a partial view for unsupported or omitted entries.

`plan GOAL`, `session ID`, and `resume ID` use a private SQLite file outside the selected workspace. Set `--data-dir DIR` to override the default at `${XDG_STATE_HOME:-$HOME/.local/state}/nexcode`. Session history includes goals and bounded workspace evidence. Use a private state directory and do not enter credentials as goals. Use `memory-add TEXT`, `memory-list [QUERY]`, and `memory-delete ID` to manage workspace notes.

Output is JSON. Add `--events` for newline-delimited lifecycle events followed by the final result. Exit status 0 indicates success, 1 failure, 2 invalid usage, and 3 paused. `SIGINT` requests cancellation.

## JSON-RPC over stdio

Run `node dist/cli.js -w /path/to/workspace rpc`. Send one JSON-RPC 2.0 request per line. The Phase 1 subset supports individual requests and `v1.cancel` notifications; it does not implement batch requests.

```json
{"jsonrpc":"2.0","id":1,"method":"v1.plan","params":{"goal":"Review the workspace"}}
{"jsonrpc":"2.0","method":"v1.cancel","params":{"id":1}}
```

Events arrive as `v1.event` notifications with a request ID and version 1 event. See the CLI implementation for method and argument mappings.

## Verify

```sh
npm run lint
npm run typecheck
npm run build
npm test
```

The tests include workspace and SQLite integration plus offline provider fixtures. See [project vision](docs/PROJECT_VISION.md), [progress](docs/PROGRESS.md), and [security](docs/SECURITY.md).

## Provider onboarding and diagnostics

Run `node dist/cli.js doctor` for host capabilities and `node dist/cli.js provider-status` for official provider links. Run `node dist/cli.js chat` for an interactive headless session with plan and read-only modes, session history, qualified model selection, quota reporting, and hidden credential entry. `/rehearse` runs a synthetic coding workflow in memory and prompts for exact preview approval before each simulated edit. See [Ubuntu setup and secure provider onboarding](docs/UBUNTU_SETUP.md) for the steps required before activation.

Phase 1C adds `verify-edits` and `verify-sandbox`. Both commands generate their own disposable fixtures. The normal agent still has no host write or terminal tools. See the [Ubuntu checks, issuer trust commands, and keyring workflow](docs/UBUNTU_SETUP.md#phase-1c-local-checks).

## Phase 2 provider commands

Use `catalog`, `provider-inspect PROVIDER`, `model-list PROVIDER`, `discover [SOURCE]`, `discovery-history`, `registry-install PATH`, `registry-history`, `quota-details`, `route-explain GOAL`, `route-history`, `benchmark`, and `benchmark-history`. Public-source discovery is credential-free. Registry review, provider account qualification, and live activation are separate steps. [Discovery](docs/PROVIDER_DISCOVERY.md) · [Adapter qualification](docs/ADAPTER_DEVELOPMENT.md) · [Protocol](docs/PROVIDER_DASHBOARD_CONTRACT.md)

## Desktop client

The Phase 3 Tauri workbench opens workspaces through a native chooser and uses the existing local engine for read-only plans, diffs, sessions, and provider inspection. See the [Ubuntu prerequisites, launch commands, and smoke checks](docs/DESKTOP.md).

For guided Cloudflare Workers AI or Groq setup, enter `/setup cloudflare` or `/setup groq` in NexCode chat. The wizard supports existing encrypted issuers and synthetic permits, with explicit approval for the fixed probe. [Provider onboarding](docs/PROVIDER_ONBOARDING.md)

## Phase 4 offline workbench

```bash
npm run build
node dist/cli.js repo-context 'workspace routing'
node dist/cli.js --mode review --events task 'Review workspace routing'
node dist/cli.js git-history
```

Ask, Plan, Review, Edit proposal, Agent proposal and Debug run against the read-only mock engine. The desktop mirrors the engine state and supports Git history and two diff layouts. The disposable rehearsal lets you inspect and approve a repair batch, then roll it back. See the [Phase 4 acceptance guide](docs/PHASE4_ACCEPTANCE.md) and [provider setup](docs/PROVIDER_ONBOARDING.md).

[Linux test packaging](docs/LINUX_PACKAGING.md) bundles a checksum-pinned Node runtime and Tree-sitter assets. Use `node dist/cli.js git-rehearse` to inspect the temporary-repository workflow and rerun it with the printed approval digest. `node dist/cli.js mcp-tools` lists the fixed built-in broker, and `mcp-call workspace_inventory` invokes its read-only tool.

## Phase 5 release candidate

Install the amd64 Debian test package and open **NexCode AI** from your application menu. First launch guides workspace selection, host diagnostics, provider setup and read-only permissions. The default mock mode requires no API key. [Installation](docs/LINUX_PACKAGING.md) · [Acceptance checklist](docs/PHASE5_ACCEPTANCE.md)

For the Phase 6 installation pilot, run `npm run verify:ubuntu` after installing development prerequisites. The command generates a sanitized local report and leaves installation, provider authorization and physical GUI checks separate. [Ubuntu installation and acceptance](docs/PHASE6_ACCEPTANCE.md)

For a final installation pilot report, run `NEXCODE_PACKAGE_DIR=/path/to/extracted/artifact npm run verify:final`. [Final acceptance workflow](docs/PHASE6_ACCEPTANCE.md#final-consolidated-sweep)
