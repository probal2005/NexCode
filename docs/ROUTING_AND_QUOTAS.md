# Routing, context, and quota policy

## Eligibility and ranking

For the selected workspace, filter routes by signed account, exact model, issuer and registry freshness, revocation, privacy, confirmed hard-free policy, current cooldown, local account quota, required tools, and fitted context. A quota window is reserved again transactionally before real transport dispatch. Use the selected preference, observed latency, completion reliability, quota headroom, and task-category success where measurement exists. Unknown observations contribute no fabricated score. Task category is selected heuristically. Live task success is unmeasured. The chat route uses recorded response completion and latency from a bounded history, which should not be interpreted as coding quality.

`route-explain` and `v2.routing.explain` explain the task classification and hypothetical eligibility without activating routes. The RPC method accepts all five numeric weights if overriding the defaults. Actual attempts and exclusions appear in `route-history`. Invalid unexecuted tool calls can fall back. Once partial text has reached the client, a failed stream pauses for a clean resume instead of silently combining two providers' answers. The agent journals a completed tool once and persists a 24-request task ceiling across restarts.

## Windows and units

The existing signed permit retains its fixed account window. An optional signed `quotaRules` list adds up to 16 entries. Each contains `id`, `scope` (`account`, `model`, or provider-wide `shared`), `unit`, `period` (`minute`, UTC `day`, UTC calendar `month`), and positive `limit`. A custom unit such as Neurons also needs a signed conservative `perRequest` amount. Reuse the same rule ID for the same shared allocation. Do not create multiple accounts to route around limits.

Reserve account and all applicable windows atomically in SQLite. A failed reservation consumes none of the windows for that attempt. Interrupted or usage-less requests retain their reservations. For known total tokens, reconcile the reservation exactly once and retain reported usage separately from estimated usage. Estimates use request bytes and output reservation. The provider stays authoritative for actual meter units and billing. External clients and other state stores may consume capacity independently. A strict route pauses on eligibility loss and resumes after an authorized route becomes available.

## Context

The agent starts from a bounded lexical file map and samples relevant files through the native read boundary. It extracts matching declaration names where supported by simple patterns, without building a language-server index. A fitter preserves system and user constraints, keeps recent complete assistant/tool pairs, deduplicates repeated tool evidence, and can truncate the newest oversized result. It reconstructs a new provider payload from canonical turns under that model's byte budget. The full conversation and checkpoint remain in SQLite; the persisted compaction summary records omitted, duplicate and truncated groups. Structured approval state and side effects remain outside prompt reconstruction. No test shows that this improves model quality.
