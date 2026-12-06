# Guided provider qualification

Cloudflare Workers AI and Groq use the same terminal flow. Gemini, Cerebras, OpenRouter, NVIDIA, Mistral, SambaNova and Ollama can be inspected through catalog metadata. Their offline adapters do not authorize live onboarding.

## Review the account and model

For Cloudflare, check [registration](https://dash.cloudflare.com/sign-up/workers-and-pages), the [account token page](https://dash.cloudflare.com/profile/api-tokens), [pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) and [data usage](https://developers.cloudflare.com/workers-ai/platform/data-usage/). Use a token scoped to the correct account and Workers AI permissions. Verify the plan in your dashboard. Workers Free gets 10,000 neurons per day, with limits resetting at 00:00 UTC and operations failing after the allocation. Workers Paid permits overage. Review the paid-only model exclusions and make sure the route uses direct Workers AI with no Gateway billing. Cloudflare documents no training and limited retention for standard stateless inference, with stated exceptions and separate handling of operational metadata. Review the agreement for your account.

For Groq, start at the [console](https://console.groq.com/), [API key page](https://console.groq.com/keys) and [rate limits](https://console.groq.com/docs/rate-limits). Confirm the exact account has a provider-enforced hard no-overage plan, check the exact model and confirm the terms for synthetic inputs. The wizard cannot establish these conditions. If evidence is missing or stale, exit before authorizing network requests.

## Use an existing issuer and permit

From your Ubuntu terminal in the Phase 3 checkout:

```bash
cd /home/probal/NexCode
. "$HOME/.nvm/nvm.sh"
nvm use
npm run build
node dist/cli.js --workspace "$PWD" chat
```

Enter `/setup cloudflare` in NexCode. In the already-running Phase 3 chat, use the wizard only if it is listed in `/help`. To load the updated engine, start the new process above.

1. Choose `existing` for the default issuer public key in `~/.config/nexcode/issuer`, or enter an enrolled fingerprint. The wizard lists fingerprints and shows the candidate fingerprint before enrolling an unknown local public key. Compare with your trusted copy. Choose `new` for a fresh issuer directory, and enter a strong passphrase twice at the hidden prompt.
2. Choose `session` in a chat holding the same token, `keyring` if previously saved through NexCode, or `hidden` and enter the same token again. The token stays in memory unless you explicitly save it to Secret Service.
3. Press Enter for the default `synthetic-permit.json`, or enter an absolute path outside the workspace. The wizard checks issuer trust, signature, expiry, scope, workspace, credential binding and model policy offline. Stop here by declining the network confirmation if all you want is inspection.
4. For an expired permit or a different model, choose `new` and supply the exact reviewed account, model and evidence reference. Confirm the no-overage and synthetic privacy evidence with `attest`. Enter the passphrase at the hidden prompt. A verified new permit is saved as a new private file beside the issuer. A new signature does not reset the account's local or provider quotas.
5. If the displayed permit is current and you have confirmed account-side eligibility, type `probe`. The wizard sends one exact model lookup. A missing model or failed lookup ends the run. Then it sends up to two fixed synthetic streaming requests, testing a structured tool call and a follow-up with a canned tool result. No workspace data is sent and there are no automatic retries. If you previously used `/validate`, check remaining local headroom before running the three-request wizard. A local preflight checks three available requests, and each dispatch still reserves quota transactionally.
6. Compare the local request count and reported token totals against the provider dashboard. Local reported tokens and upstream Cloudflare neurons use different units. Save the token to an unlocked Secret Service only if you choose `save`. The wizard leaves the provider inactive.

Use `/remove cloudflare` to clear a session credential or `/keyring-remove cloudflare` to remove the saved credential and clear the session binding. Revoke the token in the provider console to invalidate it upstream. Use `node dist/cli.js trust-revoke FINGERPRINT` to revoke an issuer in the current NexCode state directory. Repeat with `groq` for a separately qualified Groq account.

In the desktop, open **Providers**, choose the provider, and select **Add provider** for the terminal setup instructions and trusted issuer status. Refresh Providers after local setup to see quota and cooldown changes. Desktop mock sessions remain local. Workspace live activation requires a separate signed workspace permit and the CLI's existing activation checks.

## Verify on Ubuntu

The baseline Chromium test on Ubuntu 26.04.1 passed with this compatibility override:

```bash
PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 npm --prefix desktop exec -- playwright install chromium
PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 npm --prefix desktop run test:browser
```

Record the account-plan check, exact eligible model, probe outcome, observed dashboard usage, and any error code. Keep the token, key, passphrase, permit, and exact binding private.
