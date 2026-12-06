# Provider adapters and qualification

| Provider | Contract | Qualification status in this workspace |
| --- | --- | --- |
| Cloudflare Workers AI, Groq | Existing fixed-origin, account-bound transport, bearer auth, model discovery, SSE tool calls and usage | Offline-tested. No real credentials, qualified accounts, or live probes |
| Cerebras, OpenRouter, NVIDIA NIM, Mistral, SambaNova | Compatible model listing and chat streams with fixed per-provider paths | Injected transport fixtures passed. No production credential path for these additions |
| Google Gemini | Native Gemini model discovery, SSE, function-call and response messages, usage metadata | Offline-tested codec. Models requiring thought-signature replay currently fail closed |
| Ollama | Loopback-only tags and NDJSON chat contract, local digest screening, tool messages, token counts | Offline-tested codec. No daemon or real inference run. Live local onboarding requires daemon/local-only qualification |

Keep endpoint constants in the contract map and implement the shared Provider interface. Verify authentication and model-list methods against official sources and acquire independently reviewed account evidence before wiring an authenticated transport. Adapters must preserve canonical tool IDs and results across providers, normalize errors, and discard incomplete calls. Add wire fixtures for provider-specific usage, split frames, cancellation, malformed responses, and tools before qualification. Signed registry metadata does not expand the compiled endpoint allowlist or authorize credential transport.

Gemini's reviewed API-key header is `x-goog-api-key`. Compatible contracts use provider-specific fixed bearer endpoints when qualified. Ollama uses no API key and the contract targets only the designated loopback origin. A loopback daemon may still broker cloud requests. Qualify local-only operation and installed model licensing before connecting it to the agent. Ollama cloud aliases and remote metadata in the tested model contract are refused.

Follow [the Ubuntu qualification sequence](UBUNTU_SETUP.md#qualify-a-real-route-before-requesting-inference). Start with synthetic scope and dashboard reconciliation. Only then review a separate workspace scope. No-overage must be a verified provider control for that account and model. The signed permit and local estimates alone cannot guarantee it.
