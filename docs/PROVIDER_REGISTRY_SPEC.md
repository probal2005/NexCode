# Provider registry specification

## Records and trust

Maintain a signed, versioned JSON registry of stable provider IDs, legal operator identities, API origins, canonical account URLs, auth methods and scopes, policy references, plans, verification dates, evidence digests, and expiry rules. Route records bind a provider, account plan, endpoint, exact model or reviewed model class, capabilities, applicable region, data policy, metering bucket, and billing guarantees.

Use candidate, reviewed, active, suspended, and retired states. An account binding and workspace allowlist are separate from a reviewed registry record. Missing or stale evidence disables strict routing for the affected entry.

## Discovery and publication

1. Poll reviewed maintained catalogs and official sources with request budgets. Parse external content as data. Never execute repository scripts, follow credential offers, or activate a candidate automatically.
2. Normalize legal identity, HTTPS origins, authorized aliases, and endpoint paths. Merge duplicate identities by canonical host and operator. Preserve aggregators as distinct operators and record known upstream overlap for fallback.
3. Confirm endpoint ownership using official documentation and normal DNS/TLS. Validate URL, approved port and exact origin. Reject embedded user info, unsupported schemes, private and loopback targets, and redirects unless explicitly reviewed. Keep local Ollama as a separate loopback-only integration. Validate connections against rebinding and enforce destination policy at dial time.
4. Review plan eligibility, effective prices including optional tools, overage behavior, model capabilities, regions, and data terms. Link primary evidence. Human review and account entitlements are required for promotion.
5. Distribute signed snapshots with schema version, monotonically increasing version, expiry, revocations, and detached signatures. Pin trusted signing keys, reject rollback, and define signed key rotation. Cache the last valid snapshot only through its evidence expiry. Disable revoked entries and reject unknown schema versions.

## Runtime

Query models only through documented endpoints for approved providers. Cache bounded results and track source and timestamp. A listed model grants neither tool capability nor free entitlement. Use manual key registration through the OS keyring. OAuth or device flow requires a provider-published third-party client path, scoped tokens, and supported registration. Use PKCE and state for applicable flows.

For each request, intersect user policy, freshness, account-level hard cost enforcement, model capability and context requirements. Reserve quota before dispatch and reconcile reported usage. Treat missing usage conservatively, respect Retry-After, and maintain health per provider/account/model. Use passive request telemetry and explicitly authorized quota probes. Route only to providers permitted for the workspace. Keep unknown or paid routes out of strict mode and persist canonical context before switching. Never pass credentials to a redirect, a discovered candidate, the renderer, or a subprocess.

## Phase 2 wire schema

The envelope contains `issuer` (enrolled Ed25519 key fingerprint), `payload` (exact signed JSON text), and Base64 `signature`. The payload contains `kind: "nexcode-provider-registry"`, `schema: 1`, a monotonically increasing positive `version`, epoch-millisecond `issued` and `expires`, and a nonempty `providers` list. A snapshot expires within 30 days of issue. Only enrolled, nonrevoked public keys can publish it.

Each provider record requires `id`, a state in `verified-metadata`, `disabled`, or `revoked`, `verifiedAt`, HTTPS `evidence` links, `regions`, and `models`. Model records have an exact `id`, nullable `contextTokens`, and boolean `tools` and `streaming`. Required nullable policy descriptions are `privacy`, `retention`, `billing`, `freeTier`, `accountEligibility`, `resetRules`, `creditExpiry`, `requestLimits`, and `tokenLimits`. Null represents unknown. Official website, signup, docs, authentication and endpoint definitions come from the compiled contract map for the provider ID. The signed payload cannot introduce a URL for executable requests. Evidence URLs are display-only.

Install with `nexcode registry-install /absolute/path.json` outside the selected workspace, or `v2.registry.install` with an inline envelope constrained by the RPC frame limit. Updates persist an audit row and reject replays or downgrades. Revoked provider IDs remain revoked across subsequent snapshots in this state database. A current snapshot from a revoked issuer blocks its routes. After the first snapshot, a route must be in the current snapshot with a fresh verified provider, an exact model and required capabilities. Existing Cloudflare and Groq permit flows remain compatible on a fresh state database without a snapshot. In all cases a separate account qualification permit is required. The ledger is local to the chosen state directory. Restore and migration policies matter if deploying managed state across machines.
