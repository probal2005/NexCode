# Phase 0 decisions

| ID | Status | Decision and reason |
| --- | --- | --- |
| 001 | Recommended | Own the TypeScript engine and security policy. Start with narrow adapters. Manifest evidence favors this for controlling dependencies and routing; live reliability remains open. |
| 002 | Recommended | First adapter candidates are Cloudflare Workers AI on Workers Free and Groq API. Cloudflare has primary-source no-overage evidence. Groq exposes a compatible API and adds an independent operator, subject to account and free-tier verification. Gemini Developer API is the next native candidate for comparison. |
| 003 | Verified in cloud | SQLite with FTS5 is available in the tested Node build. Store canonical sessions and searchable memory locally. Treat SQLite packaging and migrations as separate verification items. |
| 004 | Required | Fail closed when free entitlement, data approval, registry freshness, or Linux isolation is uncertain. Keep billing policy separate from normalization libraries. |
| 005 | Provisional | Tauri 2 and React after headless acceptance. No Phase 1 or desktop work has begun. |
| 006 | Proposed | Apache-2.0 for NexCode, pending user approval and exact dependency notice review. Upstream references confer no blanket license for all packaged assets. |

## Phase 1 additions

| ID | Status | Decision |
| --- | --- | --- |
| 007 | Implemented | Use Linux openat2 and a pinned descriptor for reads. This avoids the Phase 0 pathname check-to-use race in the managed reader. Require Linux and procfs. |
| 008 | Implemented | Use lockfile-pinned development dependencies, no runtime npm dependencies, and Node's SQLite module. |
| 009 | Implemented | Expose newline-delimited JSON-RPC 2.0 and versioned events with a bounded request frame and asynchronous cancellation. |
| 010 | Implemented | Keep candidate adapter transports offline and reject remote routes in the router. No config or discovered model can unlock live inference. |
| 011 | Gated | Keep edit, terminal, build, rollback, and remote Git execution outside the read broker. Revisit only after Ubuntu isolation passes. |

## Phase 1B additions

| ID | Status | Decision |
| --- | --- | --- |
| 012 | Implemented offline | Require signed, expiring, account/model/workspace/credential-bound evidence before network transport can dispatch. Scope synthetic verification separately from source sharing. |
| 013 | Implemented | Enter manual keys through a muted terminal prompt and keep them only for the chat process. Use no automatic keyring fallback to plaintext. |
| 014 | Implemented | Use SQLite request reservations and cooldown keyed to the provider account. Track reported cumulative tokens separately. The cap does not replace the provider's hard no-overage mechanism. |
| 015 | Gated | Test editing and repair in an in-memory overlay. There is no host mutation backend. Keep the command broker out of agent dispatch until Ubuntu acceptance. |

## Phase 1C additions

| ID | Status | Decision |
| --- | --- | --- |
| 016 | Tested on disposable fixtures | Persist edit intent and cursors in SQLite. Use descriptor-relative, no-replace moves with private recovery slots. Stop on ambiguous state and keep recovery bytes. |
| 017 | Gated | Keep native mutations out of the agent. Use a fixed mock workflow to verify the backend and document concurrent filesystem limits before host activation. |
| 018 | Prepared, host blocked | Require descriptor-backed Bubblewrap workspace mounts. Qualify the fixed fixture independently of command dispatch. |
| 019 | Tested offline | Enroll Ed25519 issuers by normalized public-key fingerprint, retain revocations, and check the registry on each qualification and dispatch. |
| 020 | Tested with injected transport | Offer explicit Secret Service save/load/remove, retaining hidden session-only entry as the portable path. |

## Phase 2 additions

- Public discovery and registry publication are independent from account qualification. Compiled endpoints constrain executable destinations and candidates remain data.
- Registry versions are monotonic, signed by enrolled keys, and stored with a sticky provider revocation list.
- A separate multi-window ledger handles local reservations and once-only reconciliation. It preserves ambiguous usage conservatively and supplies no billing guarantee.
- Routing removes ineligible routes before ranking with measured response history and user preference. Synthetic benchmark results remain separate from live model performance.
- Preserve the read-only broker and use disposable tests for native changes. Phase 3 UI and real provider qualification remain gated.
