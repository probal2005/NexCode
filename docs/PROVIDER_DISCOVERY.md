# Provider discovery and review

Run `nexcode discover [SOURCE]` or send `v2.providers.discover` over JSON-RPC. Omit the source to scan the built-in allowlist. A scheduler may invoke the same CLI command with a private state directory. The program does not run a background scheduler. In a managed Linux environment where Node must use an existing proxy, use `NODE_USE_ENV_PROXY=1` and retain the configured TLS trust.

Discovery reads fixed HTTPS repository files from the free-API community list, LiteLLM, OpenCode, and official documentation or provider SDK repositories. It sends no credential headers, rejects redirects and unexpected response URLs, and caps time and decoded body size. It treats source bytes as data and never fetches links extracted from them. Model-list endpoints are separately accessed through qualified provider adapters. Neither a catalog mention nor a visible model establishes free billing eligibility.

The scan normalizes and deduplicates names per source and marks whether a built-in API contract exists. Unknown candidate labels do not supply a trusted operator or endpoint. History stores source, timestamp, SHA-256, and parsed candidates. A changed hash creates metadata-review proposals. Seven days is the recommended refresh window for discovery data. A fetch timestamp is distinct from the registry's verification timestamp. Names can be consolidated across sources during review.

## 6 December 2026 discovery run

All 11 configured sources fetched successfully with the CLI. There were 20 distinct candidate IDs across sources. The community list yielded 17, LiteLLM yielded nine, and the OpenCode root README yielded no normalized matches. Official resources added coverage including Cerebras, SambaNova, and Ollama. Other leads included Cohere, ModelScope, OVHcloud AI Endpoints, and SiliconFlow. None of these results changes billing eligibility or activates a route. Repository metadata checks also found the requested GitHub projects unarchived when inspected.

Use `discovery-history` to examine successful scans and provenance. Review proposals against current official endpoint, legal operator, authentication, privacy and regional terms. Known entries derive endpoints from the compiled contract map. A new endpoint must be added and reviewed in code before a registry can publish that provider. [Registry schema](PROVIDER_REGISTRY_SPEC.md)
