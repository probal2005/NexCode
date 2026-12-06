# Physical Ubuntu acceptance record

The project owner reported these results for the headless Phase 2 commit [`3b257d674c30b62ba21734424d02051ae38b182d`](https://github.com/probal2005/NexCode/commit/3b257d674c30b62ba21734424d02051ae38b182d). This is one verified compatibility configuration. The desktop feature branch and the updated dependencies were outside that run.

| Component | Physical host |
| --- | --- |
| Distribution and kernel | Ubuntu 26.04.1 LTS, 7.0.0-44-generic, x86_64 |
| Hardware | Intel Core i7-8665U, 14 GiB usable RAM |
| Toolchain | Node.js 24.22.3, npm 11.19.1, GCC 15.2.0, Git 2.53.0 |
| Isolation and tools | Bubblewrap 0.11.1 with `--ro-bind-fd`, ripgrep 15.1.0, Secret Service available |

| Check | Reported result |
| --- | --- |
| `npm ci`, lint, type check, production build | PASS |
| Automated regression tests | 49/49 PASS |
| Doctor | 11 PASS, 2 NOT TESTED |
| Native fixture | Native edits, write, journal reopen, repair and rollback all PASS |
| Sandbox fixture | Initialization, read-only mount, host sentinel isolation, network isolation and timeout all PASS |
| Secret Service fixture | Synthetic store, retrieve and delete PASS |
| Full process isolation and live provider qualification | NOT TESTED |

Ubuntu 26.04.1 on this hardware is a tested Phase 2 headless configuration. Ubuntu 24.04 remains a documented setup target with its own qualification requirements. The cloud run uses a separate Debian 13 environment. Its Bubblewrap UID map failure, unavailable Secret Service, and missing WebKitGTK network process do not describe the physical computer. Remote desktops, the Phase 3 GUI, arbitrary production mutation, and broader sandbox safety still need separate verification. [Local commands](UBUNTU_SETUP.md#physical-ubuntu-follow-up)

## Owner-reported Phase 3 checkpoint

On physical Ubuntu 26.04.1 LTS, the owner reported 56/56 automated checks at the Phase 3 checkpoint (50 engine, 3 desktop protocol, 2 Rust bridge, and 1 Chromium), with zero findings in both npm audits. Playwright 1.58.2 required the Ubuntu 24.04 x86_64 platform override on that host. The native Tauri app built and launched. Workspace selection, file explorer, editor, Git diff, mock chat and streaming passed manual checks.

Native mutation conflict protection, Secret Service round-trip, sandbox process-tree cancellation, per-process resource limits, writable fixture containment, native editing, journal recovery and rollback passed. Aggregate cgroup isolation and seven additional native GUI checks remain unconfirmed. These host results cover the pushed checkpoint. The follow-up provider wizard requires its own local smoke. Offline Cloudflare issuer, token entry, binding and signing succeeded according to the owner. Authentication, model availability and the live tool-loop remain pending.
