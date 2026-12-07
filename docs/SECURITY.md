# Security evaluation

| Control | Phase 0 evidence | Remaining work |
| --- | --- | --- |
| Workspace boundary | Positive file read and refusals for absolute paths, parent traversal, and an outward symlink passed. | The realpath prototype has a check-to-use race. Production needs descriptor-relative resolution such as openat2 with RESOLVE_BENEATH and explicit symlink policy, or a verified isolated filesystem view. Test writes, concurrent rename, mount boundaries, and broker mediation. |
| Terminal and network isolation | Bubblewrap 0.12.0 and unshare failed on read-only /proc UID mapping in cloud. | Namespace creation, write boundaries, no-network policy, process-tree kill, and resource limits are unverified. Fail closed for commands pending local checks. |
| Secrets | A child with an explicit environment allowlist did not receive a synthetic key. | The cloud shell lacked a usable session D-Bus for Secret Service. Verify scoped keyring read/write/delete in an Ubuntu desktop session. Do not persist keys in SQLite or logs. Offer session-only credentials if unlocking fails. |
| Prompt injection | A synthetic instruction could not confer shell or upload permissions in the test broker. | This proves the checked gate, not model resistance. Treat instructions from files, terminals, and MCP as data. Fuzz tool schemas and test model-generated disallowed actions against the real broker. |
| Recovery | A child process reopened SQLite, saw committed results and unresolved intent, and did not see the uncommitted row. | Test process kill, partial OS writes, external Git changes, and remote action reconciliation. Durable intent alone does not authorize retry. |

## Ubuntu retest

Use a disposable Ubuntu 24.04 desktop or VM with distro packages `bubblewrap`, `iproute2`, and `libsecret-tools`. Keep default kernel and AppArmor settings. Capture Ubuntu version and `bwrap --version`. Run the following as the ordinary desktop user. It uses a private fixture directory and synthetic data.

```sh
fixture=$(mktemp -d)
mkdir "$fixture/work"
printf 'synthetic private value\n' > "$fixture/private"
printf 'read only\n' > "$fixture/work/input"
ln -s ../private "$fixture/work/link"
host_netns=$(readlink /proc/self/ns/net)
bwrap --unshare-all --die-with-parent --clearenv \
  --setenv PATH /usr/bin:/usr/sbin:/bin:/sbin \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/sbin /sbin \
  --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --dev /dev --proc /proc --tmpfs /tmp --dir /home \
  --ro-bind "$fixture/work" /work --chdir /work -- /bin/sh -ec '
    test "$(cat input)" = "read only"
    test ! -e link && test ! -e /private && test ! -e /home/.ssh
    if touch /work/blocked 2>/dev/null; then exit 1; fi
    test "$(readlink /proc/self/ns/net)" != "$1"
    test -z "$(ip route show)"
    test -z "$(ip -6 route show)"
  ' probe "$host_netns"
```

Repeat with a dedicated writable fixture bind and confirm all writes are inside that fixture. Test killing a fixture command and its child from the broker. If namespace creation fails, capture the error and keep terminal execution unavailable on that machine. Use Secret Service with an unlocked desktop keyring and synthetic values, check equality without printing the value, clear the item, and verify absence. For example in Bash:

```bash
scope="nexcode-phase0-$$"
printf %s synthetic | secret-tool store --label='NexCode Phase 0 fixture' purpose "$scope" &&
  test "$(secret-tool lookup purpose "$scope")" = synthetic &&
  secret-tool clear purpose "$scope" &&
  ! secret-tool lookup purpose "$scope" >/dev/null
```

Run network and filesystem checks separately from the mock suite. None of these Ubuntu commands has been validated in this cloud instance.

## Phase 1 controls and limits

The native reader opens relative to a pinned workspace directory descriptor with `RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV`. It pins a regular inode before reading it through procfs, rejects multiply linked files, and has no pathname read fallback. Tests covered traversal, symlink and hard link refusals, and replacement of the selected root pathname after opening it. Search receives bytes already obtained through the reader. The inventory and content filters are bounded heuristics. Plaintext secrets in normal files can still appear in tool output and local history.

Git inspection is a distinct trust boundary. It uses fixed read-only Git commands against a conventional local metadata directory, disables known external diff and monitoring mechanisms, and avoids worktree filters. The Git metadata path still relies on ordinary Git pathname handling. Do not treat it as isolated against a malicious or concurrently replaced metadata directory. A broader Git metadata security audit is required before exposing Git to an untrusted execution mode.

CLI logs contain fixed metadata and sanitized errors. A user-owned state directory outside the workspace stores private SQLite history and workspace evidence. Data-directory parents must be controlled by the user. Session history is local plaintext. Memory deletion hides the row through SQLite and does not guarantee secure erasure. The eventual credential store remains an OS keyring integration pending the Ubuntu Secret Service probe.

Phase 1 retest reproduced Bubblewrap 0.12.0 failing with `setting up uid map: Read-only file system` and Secret Service failing to connect to session D-Bus. The Ubuntu commands above remain the qualification procedure.

## Controlled execution design

Define an approval scoped to workspace identity, exact operation, expected revision or file digest, allowed paths, and expiry. For patches and file creation, validate a staged edit plan, revalidate source digests, use descriptor-relative file creation, and record intent before writes. Record before/after hashes and surface the diff. Rollback must reconcile current hashes and preserve overlapping user changes.

For terminal, test, and build execution, use a verified runner with explicit argv, mount and network policy, process-tree cancellation, resource budgets, and credential-free child environment. Remote Git writes require separate authorization and should use their own authenticated path. Recovery reconciles unresolved edits and external operations before any retry. The Phase 1 broker exposes no mutation, terminal, build, or remote Git method.

## Phase 1B results and boundaries

The hidden terminal key prompt was exercised through a pseudo-terminal with a synthetic value. The value was absent from captured terminal output and SQLite files. CLI history for chat input is disabled. The gated provider transport holds keys in process memory, blocks redirects, restricts endpoint and model, refuses outbound transcripts containing registered keys, and redacts direct echoes across fragmented text. This is literal-value protection, not a guarantee against arbitrary transformations. No real keyring persistence or live authentication was exercised.

The native read test now includes repeated directory-to-symlink swaps. Scope remains read-only. The new edit journal and approvals cover an in-memory overlay. They provide no crash rollback of host writes. A durable native mutation backend needs descriptor-relative no-follow operations and recovery under adversarial concurrent updates before it can be exposed.

The command broker defaults to disabled and checks Bubblewrap initialization before dispatch. Its current execution profile mounts the selected workspace read-only, has no network grant, uses an empty inherited environment, applies per-process CPU/address-space limits and a wall-clock timeout, and bounds stdout/stderr. Process-group cancellation was tested with a benign host fixture. Namespace child teardown, aggregate resource isolation, mount identity races, and real approved workloads remain unverified. The CLI does not expose this broker to the agent.

Cloud doctor reported UID mapping failure and unreachable Secret Service again. Follow [Ubuntu setup](UBUNTU_SETUP.md) and the fixture checks above. Host read-write execution, networked commands, and OS keyring integration remain gated.

## Phase 1C write and qualification limits

The mutation helper opens the workspace parent and recovery vault relative to pinned directory descriptors. Native writes in the disposable tests used `O_TMPFILE`, no-replace moves, and syncs. A competing create between park and publish was preserved and the operation stopped with its original inode retained. Crash tests killed the journal owner immediately after park and publish and resumed the batch from SQLite. Rollback checks the current inode, mode, and contents, and refuses conflicting user edits.

This is recovery-oriented file-by-file application. A destination can be briefly absent between two moves. Retained originals in `.nexcode-edits` and SQLite state can contain source text. Keep them private, exclude the vault from Git, and preserve both when recovering a workspace. Multi-file isolation, retention and secure purge, preservation of replacement ACLs/xattrs and general concurrent reparenting are outside the current acceptance evidence. Linux rename is not a compare-and-swap against uncooperative directory changes. The native backend is not registered with the agent or its JSON-RPC dispatcher.

Sandbox approval checks the workspace inode and forwards a descriptor to Bubblewrap with `--ro-bind-fd`. An unsupported Bubblewrap build cannot dispatch through a pathname fallback. `verify-sandbox` cannot enable agent commands. The cloud failed at namespace startup, so host mount/network and sandbox timeout assertions were not reached. Do not treat mock launcher verification as real namespace isolation.

Issuer revocation takes effect on subsequent checks in that state directory. Requests dispatched before revocation cannot be recalled by the registry. New permits bind a credential digest, workspace, model, scope, and account and depend on the issuer's review of real no-overage controls. Keyring commands are explicit and have no plaintext persistent fallback. Real Secret Service support remains unverified on this host.

## Phase 2 changes

Discovery uses only fixed public HTTPS sources. It rejects redirects, ignores extracted destinations, and sends no provider credentials. Registry signatures, expiry, sticky revocations, and per-model permits gate route selection. The quota ledger provides local caps and does not verify provider billing. Keep credential onboarding in the dedicated interactive path.

The native helper now checks parent identity before and after rename. A disposable test replaced a parent with a symlink after the old file was parked. Publish and automatic rollback refused, the external sentinel was unchanged, and the original recovery inode was retained. This narrows the window and does not establish general filesystem compare-and-swap or qualify hostile concurrent writes. The cloud startup and Secret Service blockers persisted.

## Phase 3 desktop

The desktop IPC boundary accepts fixed methods from the local primary window, with native directory selection and capped stdio frames. Workspaces and model output remain untrusted data. CodeMirror and the diff viewer render text. Scratch edits are not saved. Exact-digest approval is available only for a disposable rehearsal. Neither the shell execution path nor mutating filesystem helpers are connected to the renderer. Remote credential operations and live activation remain in the separate qualified CLI. [Desktop runbook](DESKTOP.md)

## Physical Ubuntu evidence and follow-up

The owner-reported Phase 2 run passed the disposable native edit, Bubblewrap mount, network and timeout, and synthetic Secret Service fixtures on Ubuntu 26.04.1. Full process isolation and live qualification were untested there. The cloud retains its separate UID-mapping and desktop/keyring blockers. [Physical host record](UBUNTU_ACCEPTANCE.md)

`verify-local` executes fixed operations on newly generated synthetic workspaces. It checks replacement and rollback refusal after parent reparenting, the actual NexCode Secret Service save/load/remove adapter, cancellation of an observed detached sandbox shell and its child, applied per-process resource limits, and a writable descriptor mount confined to the disposable workspace. It never dispatches through an unrestricted host shell, exposes a writable broker operation, or changes application activation state. Aggregate cgroup containment and general filesystem compare-and-swap remain unverified.

The dependency review reproduced seven moderate npm findings on the old headless lockfile via the minimatch dependency chain (GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4). ESLint 10.16.0 and typescript-eslint 8.74.0 are pinned and compatible with Node 24.22.3 and TypeScript 5.9.3. The resolved minimatch is 11.0.10. No force-audit upgrade was used.

A locally controlled issuer authenticates the user's review only. Neither the issuer key nor a signed permit establishes no-overage. Maintain verified provider-side billing controls, a separately reviewed privacy scope, and expire or revoke evidence when terms, account settings, models, or credentials change. [Individual qualification workflow](UBUNTU_SETUP.md#individual-issuer-and-permit-workflow)

The Phase 3 desktop lockfile also updated within the existing Vite major to Vite 7.3.8 with esbuild 0.28.2. Separate npm audits of the root and desktop lockfiles reported zero known findings after the changes.

### Phase 3 qualification follow-up

The terminal wizard keeps API credentials and issuer passphrases out of the desktop renderer, JSON-RPC, command arguments and logs. It checks exact model, account, scope, approval and trust before network access, and uses the existing account quota ledger. New key and permit files are exclusive and private. The only added desktop trust operation lists issuer fingerprints and revocation flags. Paid inference, workspace mutation and arbitrary terminal execution remain gated.

Aggregate resource isolation needs an independently delegated cgroup v2 subtree. Verify availability and delegation before designing a disposable qualification fixture. A prospective broker needs to start workloads within the assigned cgroup before user code runs, cap `memory.max`, `pids.max` and `cpu.max`, keep cgroup control files inaccessible inside the sandbox, and verify accounting and teardown using `cgroup.events` and `cgroup.kill`. Per-process limits and successful Bubblewrap teardown do not establish those properties. The cloud cgroup v2 mount is read-only. The physical host delegation and aggregate fixture are pending. [Kernel cgroup v2 reference](https://docs.kernel.org/admin-guide/cgroup-v2.html)

## Phase 4 gates

The new task and context methods use the existing bounded workspace reader. Mode switching does not grant capabilities. The FTS index persists identifiers, relative imports and paths only, with a content hash for each sampled file. Repository source, identifiers and AGENTS.md text are untrusted. SQLite schema version 9 is used for this index. Use a separate state directory for cross-version testing, since a Phase 3 binary expects version 8.

Rollback affects only the explicitly approved in-memory rehearsal fixture. Git history uses fixed local read-only plumbing. Extension manifest inspection cannot start a process, connect to MCP, write a file, or issue a grant.

The cloud cgroup v2 mount exposes CPU, memory and process controllers but is read-only. Qualification still requires a delegated local subtree, aggregate workload tests and verified teardown. A successful native build, per-process test or disposable repair does not open production execution.

### Phase 4 completion boundary

The Node archive is verified against a pinned official SHA-256. Parser modules are pinned in npm's lockfile, staged from installed dependencies, and invoked only over bounded files read by the native workspace policy. Syntax-based reference matches can be ambiguous and must not authorize edits. The local MCP inventory broker cannot execute commands or contact a network service. The Git rehearsal uses a fresh private repository, explicit approval, fixed commands and fixture-only author identity. There is no workspace mutation or remote Git action exposed by the rehearsal.

The RustSec advisory for `chrono` concerns maintenance. `cargo tree -i chrono` reported no active native Linux reverse dependency in this build, while Cargo.lock still includes it as an optional transitive dependency of `serde_with`. Maintain the locked Tauri dependency set until there is a tested compatible fix.

## Phase 5 acceptance changes

First launch persists only completion status in renderer storage. Provider credentials and issuer passphrases remain in the trusted terminal flow. The SQL parser reads bounded source through the native workspace reader and executes no SQL. It derives candidate links only for uniquely indexed names.

The native edit lock waits up to three seconds for an orphaned helper or concurrent writer to release its advisory lock. A timeout kills only the fixed waiting helper and fails closed. SQLite migration exceptions now distinguish contention and migration failures without disclosing private database contents. The user-systemd cgroup check exercises a disposable service and does not authorize application broker dispatch.

The Phase 6 aggregate fixture limits a transient systemd user service and invokes the actual broker with fixed synthetic requests. It checks membership of observed sandbox descendants, read-only workspace mount, absence of host sentinel and cgroup access, separate network namespace and cancellation. It grants no new production privileges. CPU and memory limit readback does not replace workload saturation testing or crash recovery qualification. The Ubuntu acceptance report records whitelisted statuses and check names, and never includes raw provider responses or credentials.
