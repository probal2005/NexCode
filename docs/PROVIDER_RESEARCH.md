# Provider research and eligibility

Evidence reviewed **6 December 2026**. This inventory distinguishes a published plan from account eligibility. No credentials were supplied, no account was created, and no authenticated request was sent. Public provider documentation hosts were denied by the cloud proxy. Sources marked official GitHub were accessible and inspected. Other links identify the proposed onboarding and follow-up sources. URLs and procedures marked candidate require confirmation before use. Free API access and the right to use a specific model commercially are separate questions.

Unless explicitly stated below, these fields remain **unverified** for every provider: exact model entitlement and context, per-account requests and tokens per minute/day, reset schedule and credit expiry, paid overage controls, retention and training, processing jurisdictions, geographic signup, and commercial/provider/model terms. No model has passed a live NexCode tool-call or streaming check. “Unknown” is ineligible in strict zero-cost mode.

## Cloudflare Workers AI — published free allocation

- **Onboarding and authentication.** Create a Workers account, open Workers AI, and create a scoped API token for the account using the dashboard or documented template. Use Bearer authentication and the account ID. REST base is `https://api.cloudflare.com/client/v4/accounts/{account_id}/ai`, with native `/run/{model}` and compatible `/v1` below it. [Signup](https://dash.cloudflare.com/sign-up/workers-and-pages) · [Official REST source](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/workers-ai/get-started/rest-api.mdx)
- **Models and capabilities.** The REST example uses `@cf/meta/llama-3.1-8b-instruct`. The pricing source lists metered examples such as `@cf/openai/gpt-oss-20b` and explicitly identifies certain models as paid-only. The compatible API supports chat completions for most text models and Responses for supported GPT-OSS models. Confirm the precise free-plan model list, context, streaming, and function-call support in the account before choosing the first model. [Official compatibility source](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/workers-ai/configuration/open-ai-compatibility.mdx)
- **Limits and billing.** Workers Free has 10,000 Neurons per day, reset at 00:00 UTC (05:30 IST). Official source says excess operations fail on Workers Free. Workers Paid can charge for excess usage at $0.011 per 1,000 Neurons. Some models need a paid billing method. A recurring daily allocation is documented. Model-level request/token limits are separate and unverified. Require an actual Workers Free account, a free-plan model, and no AI Gateway billing route. Privacy, commercial suitability, and binding regional terms remain open. [Official pricing source](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/workers-ai/platform/pricing.mdx) · [Terms](https://www.cloudflare.com/terms/)

## Groq — free access candidate

- **Onboarding.** Sign in to GroqCloud and create an API key in the key dashboard. Official SDK shows API-key chat completions, streaming, and an example using `openai/gpt-oss-20b`. Candidate compatible base `https://api.groq.com/openai/v1`, using Bearer authentication. Model entitlement, tool behavior and context on a free account remain unverified. [Console](https://console.groq.com/) · [Keys](https://console.groq.com/keys) · [Official SDK](https://github.com/groq/groq-typescript) · [API docs](https://console.groq.com/docs/overview)
- **Policy.** Upstream integration evidence does not establish a recurring free plan for this user, zero overage, any request/token limits, credit expiry, reset timing, or whether private code may be sent. Check the account plan, current model limits and data controls before routing. [Limits](https://console.groq.com/docs/rate-limits) · [Terms](https://groq.com/terms-of-use/)

## Gemini Developer API — free access candidate

- **Onboarding.** Sign in to Google AI Studio and create a Gemini Developer API key for an eligible project. The official SDK separates this from Vertex AI and documents native streaming, tool calling, and multi-turn support. Developer API origin is `https://generativelanguage.googleapis.com`. Pin a documented API version and use API-key authentication, preferably via header. Model versions and capability limits vary. [AI Studio and API keys](https://aistudio.google.com/apikey) · [Official SDK](https://github.com/googleapis/js-genai) · [API docs](https://ai.google.dev/gemini-api/docs)
- **Policy.** Verify model-specific free pricing, project billing status, quota reset, supported countries, training and retention terms, and permitted use for the user's account. A long model context or a model appearing in discovery does not establish free availability. [Pricing](https://ai.google.dev/gemini-api/docs/pricing) · [Rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) · [Terms](https://ai.google.dev/gemini-api/terms) · [Regions](https://ai.google.dev/gemini-api/docs/available-regions)

## Cerebras — free access candidate

- **Onboarding.** Use Cerebras Cloud and its key-management interface to issue a project key. Official Node SDK documents API-key use, chat streaming and default origin `https://api.cerebras.ai`. Confirm the documented `/v1` compatible base and exact tools and context on the selected model. [Cloud and key dashboard](https://cloud.cerebras.ai/) · [Official SDK](https://github.com/Cerebras/cerebras-cloud-sdk-node) · [Docs](https://inference-docs.cerebras.ai/)
- **Policy.** Current availability of self-serve free access, qualifying models, quotas, billing boundaries, and data terms are unverified. [Limits](https://inference-docs.cerebras.ai/support/rate-limits)

## OpenRouter — free model candidate

- **Onboarding.** Sign in and generate a scoped/capped key through the key settings if the account supports one. Official SDK uses API-key authentication and base `https://openrouter.ai/api/v1`. Review the public model metadata and each concrete upstream route before using tools or streaming. Protect against route changes and implicit fallback. OAuth is a candidate pending verification of the documented third-party flow and scopes. [Signup](https://openrouter.ai/sign-up) · [Keys](https://openrouter.ai/settings/keys) · [Official SDK](https://github.com/OpenRouterTeam/typescript-sdk) · [Docs](https://openrouter.ai/docs)
- **Policy.** Explicitly priced free variants are candidates. A `:free` suffix or zero advertised price must be corroborated by current account and feature policy. Limits, allowed data policies and upstream retention differ by route. Treat aggregated capacity as potentially overlapping with direct providers. [Limits](https://openrouter.ai/docs/api/reference/limits) · [Privacy](https://openrouter.ai/privacy)

## NVIDIA NIM — developer access or evaluation candidate

- **Onboarding.** Candidate workflow is to register for the NVIDIA Developer program, select an API Catalog model, and generate a key through the official portal. Candidate compatible base is `https://integrate.api.nvidia.com/v1` with Bearer authentication. Verify origin and account procedure against the model's official API reference. Streaming, tool support, model context and free model availability are model-specific and unverified here. [API Catalog](https://build.nvidia.com/) · [API reference](https://docs.api.nvidia.com/nim/reference/llm-apis)
- **Policy.** Whether access is recurring free, temporary evaluation, or paid for the intended account is unverified, including expiry and permitted commercial usage. Local NIM and hosted NVIDIA endpoints are different products for hardware and licensing purposes.

## Mistral — evaluation/free-plan candidate

- **Onboarding.** Create a La Plateforme account and workspace and issue a key. Official TypeScript SDK documents API keys and global origin `https://api.mistral.ai`, with additional EU and US origins in source. Confirm exact `/v1` operations and regional eligibility for the selected account. Tools, streaming and context must be checked per model. [Console and keys](https://console.mistral.ai/api-keys/) · [Official SDK](https://github.com/mistralai/client-ts) · [Docs](https://docs.mistral.ai/)
- **Policy.** Verify whether an experimentation tier is available, whether it is time-limited, whether credit or billing registration is required, and data-use or commercial restrictions. [Tier documentation](https://docs.mistral.ai/deployment/laplateforme/tier/)

## SambaNova — free-key candidate

- **Onboarding.** Official starter kit directs users to SambaCloud and its API section to generate a key, and describes obtaining a free key. Candidate compatible base `https://api.sambanova.ai/v1`, using Bearer authentication. Current model list, tools, streaming, and context need official account confirmation. [Signup](https://cloud.sambanova.ai/) · [Keys](https://cloud.sambanova.ai/apis) · [Official starter kit](https://github.com/sambanova/ai-starter-kit) · [Docs](https://docs.sambanova.ai/)
- **Policy.** A free key is not a confirmed recurring no-charge inference tier. Verify quota, duration, trial/paid boundary, and admissible source code before any request.

## Other candidates and exclusions

- **Hugging Face Inference Providers — paid for free accounts under the inspected official pricing source.** Its current docs source lists no included credits on free accounts and requires credit purchase. Do not infer free eligibility from older catalogs. Router base is `https://router.huggingface.co/v1`. Signup and token creation are available through Hugging Face; route capabilities and model-specific policies still vary. [Signup](https://huggingface.co/join) · [Token settings](https://huggingface.co/settings/tokens) · [Official pricing source](https://github.com/huggingface/hub-docs/blob/main/docs/inference-providers/pricing.md)
- **Local Ollama — locally hosted option.** Official repository documents loopback API and `OLLAMA_NO_CLOUD=1`. Use explicitly chosen installed local models only and keep daemon bound locally. Models have their own licenses and hardware requirements. No inference API subscription or account is necessary for the local path. Context and tool support depend on the model and configuration. No local inference benchmark ran. [Ollama](https://ollama.com/) · [Official FAQ source](https://github.com/ollama/ollama/blob/main/docs/faq.mdx)
- **Additional catalog leads.** Cohere, Z AI, ModelScope, and other names in the community list are discovery entries only. Reported trial keys go into a separate candidate class and confer no recurring or commercial entitlement. No temporary trial was confirmed for this user. [Community catalog](https://github.com/mnfst/awesome-free-llm-apis)

## Qualification before any live call

Confirm account ownership and sign-up region, exact model and endpoint, plan and billing status, hard no-charge enforcement, maximum request cost including tools, usage reporting, quota conditions and reset time, model license, and source-code policy. Use a synthetic task and authorized credentials stored through the environment or OS keyring. An HTTP success, or a cost field of zero on one response, cannot establish future non-billability.

## Phase 1 adapter preparation

Cloudflare and Groq share a narrow compatible candidate adapter with fixed origins, an injected transport, model-response parsing, tool schemas and streamed arguments, cancellation, and Retry-After handling. Cloudflare requests require a validated account identifier. Its model-list response shape and route support remain unverified against a live account. Model discovery produces no entitlement or capability claim. Offline fixtures tested the SSE path and Groq throttling. No credential retrieval, real network transport, or remote route registration is present in the CLI.

## Phase 1B qualification

The fixed Cloudflare model search path is `/client/v4/accounts/{account_id}/ai/models/search`, and chat uses the compatible `/ai/v1/chat/completions` path. Discovery currently reads the first bounded result page. Groq uses its compatible model and chat paths and supports normalized usage extracted from compatible or Groq-specific event fields. Model discovery and authentication success do not establish free eligibility. [Cloudflare TypeScript models resource](https://github.com/cloudflare/cloudflare-typescript/blob/main/src/resources/ai/models/models.ts) · [Groq stream types](https://github.com/groq/groq-typescript/blob/main/src/resources/chat/completions.ts)

CLI registration is session-only. Real fetch is behind an expiring signed qualification record and a fixed-origin account-bound transport. No credentials or issuer-trusted qualification were available in the current environment. All authenticated-path evidence in this phase is from injected offline HTTP responses. Use [Ubuntu setup](UBUNTU_SETUP.md) for exact onboarding and qualification.

## Phase 1C readiness

The CLI supports persistent trusted issuer enrollment and revocation, offline permit inspection, and explicit Secret Service storage. Revoke the old fingerprint and enroll a different verified fingerprint when rotating trust. Active routes check that the issuer remains trusted before dispatch. No actual account evidence, credential, live provider validation, or keyring round trip was available in the cloud. The separate synthetic and workspace scopes continue to apply. [Ubuntu qualification instructions](UBUNTU_SETUP.md#phase-1c-local-checks)

## Phase 2 adapter inventory

The official and community repository scan and the offline contract inventory are recorded in [discovery](PROVIDER_DISCOVERY.md) and [adapter development](ADAPTER_DEVELOPMENT.md). API access, pricing, retention, quotas, and account no-overage are still reviewed per route and region. The seven added contracts do not ship qualified credential transports.

### Phase 3 Cloudflare model review

Cloudflare's published model schema lists the Qwen 2.5 Coder 32B Instruct model as non-deprecated, with a 32,768-token context and fields for SSE streaming, tools and tool calls. The API documentation says most Workers AI text models support the OpenAI Chat Completions endpoint. The schema supports keeping Qwen as the first candidate. Whether this account can reach it and whether its compatible endpoint emits NexCode's expected SSE tool calls remains unverified. A secondary candidate is Meta Llama 3.3 70B Instruct FP8 Fast, whose official schema also advertises streaming and tool calling. Selecting it requires a fresh exact-model permit and a fresh eligibility review. [Qwen schema](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/workers-ai-models/qwen2.5-coder-32b-instruct.json) · [Llama schema](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/workers-ai-models/llama-3.3-70b-instruct-fp8-fast.json) · [Compatible API](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/)

The account-scoped official SDK specifies a `search` filter. NexCode searches by the exact permit model and compares returned model names, which are distinct from Cloudflare catalog UUIDs. The lookup can establish visibility with the scoped account token. It cannot establish billing or runtime tool fidelity. [Cloudflare SDK](https://github.com/cloudflare/cloudflare-typescript/blob/main/src/resources/ai/models/models.ts) · [Pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) · [Data use](https://developers.cloudflare.com/workers-ai/platform/data-usage/)
