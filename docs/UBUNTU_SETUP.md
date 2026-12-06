# Ubuntu 24.04 setup and verification

Use an ordinary user account on Ubuntu 24.04. The local checks below leave kernel and AppArmor settings at their defaults. Use a disposable VM or checkout for isolation evaluation.

## Install and run the headless CLI

```sh
sudo apt-get update
sudo apt-get install --no-install-recommends build-essential linux-libc-dev git ripgrep bubblewrap iproute2 libsecret-tools libglib2.0-bin util-linux openssl
# With nvm already installed from its official distribution, run from the NexCode checkout.
nvm install
nvm use
npm ci --ignore-scripts
npm run lint
npm run typecheck
npm run build
npm test
node dist/cli.js --workspace . doctor
node dist/cli.js --workspace . --events plan 'Map the workflow and identify tests'
node dist/cli.js --workspace . chat
```

Use Node 24.22.3 if selecting Node through a different version manager. The expected doctor results include PASS for the native helper, scoped inventory, SQLite, and installed tools. Sandbox initialization and Secret Service depend on the host. A namespace startup PASS is a prerequisite for isolation acceptance. It does not show that process teardown, host file isolation, or resource ceilings pass.

Run the fixture commands under [Ubuntu retest](SECURITY.md#ubuntu-retest) in an unlocked desktop session. Record Bubblewrap startup, read-only workspace and unmounted file results, network namespace and route results, and the synthetic keyring round trip. Also exercise unshare, resource ceilings, and process-tree cancellation using a known benign fixture. Compare the state of the host workspace and fixture process tree after cancellation. Keep host execution closed until those checks and a review of pathname, resource, and journal boundaries pass. A system whose policy denies namespaces should continue using the read-only CLI.

## Qualify a real route before requesting inference

1. Use the official accounts linked by `node dist/cli.js provider-status`. For Cloudflare, verify Workers Free, select an eligible Workers AI model, confirm excess requests fail without charge, avoid AI Gateway billing, and create an account-scoped token with only needed permissions. For Groq, verify the selected account, model, hard no-overage behavior, terms, region, and quota. Verify each provider's data policy for synthetic probes and, separately, workspace source.
2. Obtain your organization's trusted qualification issuer's Ed25519 public key and put it outside the selected repository. Review [the permit format](#permit-format). NexCode ships no production trust key or current account attestations. Enabling billing or setting a budget alert does not qualify an account.
3. Start `node dist/cli.js --workspace /absolute/project --trust-key /absolute/trusted-issuer.pub chat`. Use `/add cloudflare` or `/add groq`, then enter the key at the **hidden terminal prompt**. Do not paste keys into chat messages, prompts, shell commands, files in the project, or support logs. Credentials are held in process memory and discarded on session exit. No automatic keyring persistence is enabled.
4. Use `/binding cloudflare` or `/binding groq` for the canonical workspace and credential digest, and share those metadata only with the trusted issuer. The issuer should independently verify account ownership, the credential binding, model, documented no-overage mechanism, privacy, and both scopes. Keep the resulting permit outside the workspace.
5. With a signed synthetic permit, run `/validate cloudflare /absolute/cloudflare-synthetic.json` for authentication and the first model-list response. Then run `/probe cloudflare /absolute/cloudflare-synthetic.json` for a fixed two-request streaming tool loop with synthetic data only. Replace the provider and path for Groq. Verify the model and compare quota/usage in the official dashboard. These commands make live requests only after permit validation. If the account, model, or policy is uncertain, stop before requesting a permit.
6. Use `/activate cloudflare /absolute/cloudflare-workspace.json` only with a separately signed workspace-scoped permit. Repeat for Groq to enable qualified fallback. Inspect `/status` and `/quota`. Use `/model groq` to prefer its qualified model or `/model auto` to use activation order. Work pauses if all routes are unavailable. Use `/sessions` and `/resume ID` after the verified quota window recovers, re-registering credentials and reacquiring current permits if the chat process ended. `/deactivate PROVIDER` drops the route, and `/remove PROVIDER` also removes the in-process key. Revoke unused keys in the provider dashboard.

## Permit format

An envelope contains `payload` (the exact UTF-8 JSON text signed) and `signature` (the Ed25519 signature encoded in Base64). The issuer should deliver the signed envelope over a trusted channel. The verifier accepts these payload fields:

| Field | Meaning |
| --- | --- |
| `version` | 1 |
| `provider`, `account` | `cloudflare` or `groq`, plus a stable account identifier. Cloudflare uses its 32-character lowercase hex account ID. Keep the same identifier for keys sharing an account's quota. |
| `credentialSha256`, `workspace`, `model` | Exact credential digest, canonical workspace root, and qualified model ID. |
| `scope` | `synthetic` for discovery and the fixed probe, or `workspace` for approved source sharing. |
| `hardFree`, `privacyApproved`, `evidence` | Both booleans must be true, with a reference to the underlying review. |
| `expires`, `requestLimit`, `windowMs`, `contextBytes` | Expiration in Unix epoch milliseconds within seven days, reviewed local request ceiling, local window length, and bounded context size. |

The signature authenticates the issuer's judgment. It cannot verify current provider billing by itself. The SQLite ledger is a conservative local request cap shared across workspaces using the same state directory and account identifier. Provider-reported tokens are recorded separately. External clients and other state directories may also consume upstream quotas.

## Phase 1C local checks

After installing and building with the commands above, run these diagnostics from the checkout:

```sh
node dist/cli.js --workspace . doctor
node dist/cli.js verify-edits
node dist/cli.js verify-sandbox
```

`verify-edits` creates its own disposable directory and ignores the selected project. It runs mock planning, native writes and recovery, and rollback. `verify-sandbox` also creates its own fixture and checks the descriptor-backed read-only mount, a host-only sentinel, network namespace and routes, and timeout. Use a Bubblewrap build whose `bwrap --help` lists `--ro-bind-fd`. If the distro package lacks this option, the descriptor fixture cannot qualify. Do not substitute an unrestricted host command or a pathname mount. The fixture PASS still requires the additional host and process-tree checks under [Security](SECURITY.md#ubuntu-retest) before enabling agent execution.

### Manage issuer trust and credentials

Compare the issuer public-key fingerprint with a trusted out-of-band value. Store the public key and permits outside the selected workspace under user-controlled directories. Enroll, list, and revoke using the same state directory as chat:

```sh
node dist/cli.js --workspace /absolute/project trust-add /absolute/trusted-issuer.pub
node dist/cli.js --workspace /absolute/project trust-list
node dist/cli.js --workspace /absolute/project chat
# To revoke a retired issuer, use its exact printed fingerprint.
node dist/cli.js --workspace /absolute/project trust-revoke ISSUER_FINGERPRINT
```

In chat, use `/issuer ISSUER_FINGERPRINT`, then `/add groq` or `/add cloudflare`. Enter the credential only at the hidden prompt. The optional `/keyring-save PROVIDER`, `/keyring-load PROVIDER`, and `/keyring-remove PROVIDER` commands use the unlocked desktop Secret Service for that workspace and provider. Use the synthetic keyring test in [Security](SECURITY.md#ubuntu-retest) before storing real credentials. If integration is unavailable, use session-only entry. Provider activation is cleared when a credential is replaced or removed.

Use `/check-permit PROVIDER /absolute/permit.json` before validation to inspect signature, model, scope, and expiry without making a request. Confirm the issuer independently verified the exact account, hard no-overage enforcement, model and data policy before submitting `/validate` or `/probe`. For rotation, enroll a different verified key, revoke the retired fingerprint, and obtain fresh permits from the new issuer.

## Phase 2 acceptance

After the local Phase 1C checks, run `discover community`, `catalog`, `route-explain 'Review repository'`, and `benchmark`. Inspect `discovery-history`, `route-history`, and `benchmark-history` in the same private state directory. Review team-signed metadata before installing it. Use separately reviewed no-overage account permits for any live validation. Continue to run mount, process-tree, keyring, and mutation boundary checks on a real Ubuntu host before activation. [Discovery](PROVIDER_DISCOVERY.md) · [Benchmarks](PROVIDER_DASHBOARD_CONTRACT.md#benchmark)

## Physical Ubuntu follow-up

Ubuntu 26.04.1 LTS x86_64 is now a user-tested headless configuration at the Phase 2 baseline. The commands above also document Ubuntu 24.04 setup. See [the physical acceptance record](UBUNTU_ACCEPTANCE.md) for version-specific evidence and untested gates. After installing the prerequisites, run from this Phase 3 checkout in an unlocked desktop session as your ordinary user:

```sh
nvm use
npm ci --ignore-scripts
npm run lint
npm run typecheck
npm run build
npm test
node dist/cli.js doctor
node dist/cli.js verify-edits
node dist/cli.js verify-sandbox
node dist/cli.js verify-local
```

`verify-local` returns 0 when its runnable fixtures pass, 1 on a failed assertion or unexpected error, and 3 if a prerequisite blocks a fixture. It separately marks aggregate resource isolation and live qualification NOT TESTED. It generates disposable directories and synthetic keyring entries. It does not modify OS settings, use a provider key, or enable production tools. If the sandbox rows are blocked, check the host namespace policy and Bubblewrap support. If the keyring row is blocked, run the command from an unlocked Secret Service desktop session with `libsecret-tools`. Share the JSON results without workspace source, credential digests, or private evidence. For the workbench itself, run the separate [native desktop smoke test](DESKTOP.md).

## Individual issuer and permit workflow

An individual can keep a dedicated local Ed25519 issuer. Keep its passphrase-protected key outside the checkout and use a separate verified reviewer if you cannot establish the provider controls yourself. Check the official account plan, exact model, a provider-enforced no-overage condition, usage limits and reset windows, permitted data scope, and privacy/retention terms. Prefer evidence from account settings, official terms, or written provider confirmation. A free label, credits, or a budget alert is insufficient. Leave the route disabled when evidence is missing. No requests are needed to prepare or inspect a permit.

### Create and enroll a local issuer

Run once from your project checkout. The private directory is created exclusively to avoid replacing existing keys.

```sh
project=$(pwd -P)
issuer_dir="$HOME/.config/nexcode/issuer"
mkdir -p "$(dirname "$issuer_dir")"
(umask 077; mkdir "$issuer_dir" &&
  openssl genpkey -algorithm ED25519 -aes-256-cbc -out "$issuer_dir/issuer.pem" &&
  openssl pkey -in "$issuer_dir/issuer.pem" -pubout -out "$issuer_dir/issuer.pub")
openssl pkey -pubin -in "$issuer_dir/issuer.pub" -outform DER | sha256sum
node dist/cli.js --workspace "$project" trust-add "$issuer_dir/issuer.pub"
node dist/cli.js --workspace "$project" trust-list
node dist/cli.js --workspace "$project" chat
```

Compare the fingerprint from OpenSSL with the enrolled value. In chat select `/issuer FINGERPRINT`, enter the provider credential at the hidden `/add PROVIDER` prompt, then run `/binding PROVIDER`. The binding prints the canonical workspace and digest required by the permit. Keep chat open while preparing the permit in another terminal, or use the same credential in a new chat. Do not paste the API key into a command, payload, or support message.

### Sign reviewed metadata offline

Create `$HOME/.config/nexcode/issuer/synthetic-payload.json` in a private editor. Fill the exact account, model, metadata from `/binding`, short Unix epoch millisecond expiry, limits and evidence reference using [the permit fields](#permit-format). Set `scope` to `synthetic`. Set `hardFree` and `privacyApproved` to true only when the evidence supports both. Generate an example one-hour expiry with `node -p 'Date.now() + 3600000'`. Then sign a new permit file:

```sh
issuer_dir="$HOME/.config/nexcode/issuer"
chmod 600 "$issuer_dir/synthetic-payload.json"
node scripts/sign-permit.mjs "$issuer_dir/synthetic-payload.json" \
  "$issuer_dir/issuer.pem" "$issuer_dir/synthetic-permit.json"
```

OpenSSL prompts for the issuer key passphrase. The signer creates a private output file and refuses to overwrite an existing permit. In chat run `/check-permit PROVIDER /absolute/path/to/synthetic-permit.json` to inspect the binding offline. Only after reviewing both the evidence and its expiry should you choose a live synthetic `/validate` or `/probe` and compare its usage with the official dashboard. A later workspace permit needs separate approval for sending source code and a fresh signing decision. Revoke the issuer with `trust-revoke FINGERPRINT` and revoke or rotate the API credential at the provider when appropriate. The GUI and acceptance command cannot activate these routes.

For the shorter Phase 3 setup, start chat and use `/setup cloudflare` or `/setup groq`. The wizard can reuse an existing issuer and permit and prompts before network access. [Guided onboarding](PROVIDER_ONBOARDING.md)
