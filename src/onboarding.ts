import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, relative } from 'node:path'
import { Fault } from './core.js'
import { probeInference, QualifiedRoute } from './qualification.js'
import type { ProviderId, SessionCredentials } from './qualification.js'
import type { Store } from './store.js'

export function privateLocation(path: string, workspace: string) {
  const child = relative(workspace, realpathSync(path))
  if (!child || (!isAbsolute(child) && child !== '..' && !child.startsWith('../'))) {
    throw new Fault('PERMISSION', 'Keep issuer files and permits outside the selected workspace')
  }
}

export function createIssuerFiles(privatePath: string, publicPath: string, passphrase: string) {
  if (passphrase.length < 12) throw new Fault('INPUT', 'Use a passphrase of at least 12 characters')
  const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  })
  writeFileSync(privatePath, privateKey, { flag: 'wx', mode: 0o600 })
  writeFileSync(publicPath, publicKey, { flag: 'wx', mode: 0o600 })
  return publicKey
}

export function draftSynthetic(provider: ProviderId, workspace: string, credentials: SessionCredentials,
  account: string, model: string, evidence: string, now: number) {
  const digest = credentials.fingerprint(provider)
  if (!digest || !evidence || evidence.length > 200 || credentials.contains(evidence + model + account) ||
      !model || model.length > 200 || !(provider === 'cloudflare' ? /^[a-f0-9]{32}$/ : /^[a-zA-Z0-9_-]{1,100}$/).test(account)) {
    throw new Fault('QUALIFICATION', 'Check the account, exact model, evidence reference and credential')
  }
  return JSON.stringify({ version: 1, provider, workspace, credentialSha256: digest, account, model, evidence,
    scope: 'synthetic', hardFree: true, privacyApproved: true, expires: now + 3600000,
    contextBytes: 8192, requestLimit: 3, windowMs: 3600000 })
}

export function signSynthetic(payload: string, path: string, workspace: string, passphrase: string) {
  privateLocation(path, workspace)
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) || info.size > 8192) {
      throw new Fault('PERMISSION', 'Use a private user-owned issuer key')
    }
    const bytes = Buffer.alloc(8193)
    try {
      let size = 0
      while (size < bytes.length) {
        const count = readSync(fd, bytes, size, bytes.length - size, null)
        if (!count) break
        size += count
      }
      if (size === bytes.length) throw new Fault('LIMIT', 'Issuer key exceeds size limit')
      const pem = bytes.subarray(0, size)
      if (!pem.subarray(0, 40).toString().startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----')) {
        throw new Fault('QUALIFICATION', 'Use an encrypted Ed25519 issuer key')
      }
      const key = createPrivateKey({ key: pem, passphrase })
      if (key.asymmetricKeyType !== 'ed25519') throw new Fault('QUALIFICATION', 'Use an Ed25519 issuer key')
      return { payload, signature: sign(null, Buffer.from(payload), key).toString('base64') }
    } finally { bytes.fill(0) }
  } finally { closeSync(fd) }
}

export async function qualifySynthetic(route: QualifiedRoute, store: Pick<Store, 'reserveQuota' | 'throttleQuota' |
  'reserveBudget' | 'reconcileBudget' | 'accountQuota'>, signal: AbortSignal, request: typeof fetch = fetch) {
  if (!route.eligible('synthetic')) throw new Fault('QUALIFICATION', 'Synthetic qualification required')
  signal.throwIfAborted()
  const quota = store.accountQuota(route.bucket)
  const now = Date.now()
  const available = quota && Number(quota.reset) > now ?
    Math.min(route.requestLimit, Number(quota.requestLimit)) - Number(quota.used) : route.requestLimit
  if (available < 3 || Number(quota?.cooldown ?? 0) > now) {
    const retryAt = Math.max(Number(quota?.cooldown ?? 0), available < 3 ? Number(quota?.reset ?? 0) : 0)
    const seconds = Math.max(0, Math.ceil((retryAt - now) / 1000))
    throw new Fault('QUOTA', route.requestLimit < 3 ? 'The signed permit must allow three requests' :
      `Three requests must be available before starting qualification. Retry in ${seconds}s (after ${new Date(retryAt).toISOString()}). Check permit expiry before retrying.`)
  }
  const adapter = route.adapter(store, 'synthetic', request)
  const models = await adapter.discover(signal)
  if (!models.some(model => model.id === route.model.id)) {
    throw new Fault('QUALIFICATION', 'The exact permitted model was not returned by account discovery')
  }
  const result = await probeInference(adapter, route.model.id, signal)
  const [provider] = JSON.parse(route.bucket)
  return { ...result, discoveryRequests: 1, provider, model: route.model.id,
    quota: store.accountQuota(route.bucket), activated: false }
}
