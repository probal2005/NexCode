import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createIssuerFiles, draftSynthetic, privateLocation, qualifySynthetic, signSynthetic } from './onboarding.js'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { registryAllows } from './catalog.js'
import { Agent, mockRouter } from './agent.js'
import { ReadBroker } from './broker.js'
import { Fault, publicFault, string } from './core.js'
import { providers, providerId, probeInference, QualifiedRoute, SessionCredentials } from './qualification.js'
import type { ProviderId } from './qualification.js'
import { Router } from './providers.js'
import type { Provider } from './providers.js'
import { CodingRehearsal } from './rehearsal.js'
import { enrollIssuer, issuerIdentity, localMetadata } from './trust.js'
import { Keyring } from './keyring.js'
import { Store } from './store.js'
import type { Workspace } from './workspace.js'

export function providerStatus(credentials = new SessionCredentials(), active = new Set<ProviderId>()) {
  return Object.entries(providers).map(([name, info]) => {
    const id = providerId(name)
    return { id, ...info, credential: credentials.has(id) ? 'session-only' : 'absent',
      qualification: active.has(id) ? 'verified-signature' : 'unverified', activated: active.has(id) }
  })
}

export async function chat(workspace: Workspace, directory: string, trustPath: string | undefined, signal: AbortSignal) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Fault('INPUT', 'Interactive chat requires a terminal')
  const material = trustPath ? localMetadata(trustPath, workspace.root) : undefined
  const store = new Store(directory, workspace.root)
  let issuer: string | undefined
  try {
    if (material) issuer = enrollIssuer(store, material)
  } catch (error) { store.close(); throw error }
  let muted = false
  const terminal = new Writable({ write(chunk, _encoding, done) {
    if (muted) done()
    else process.stdout.write(chunk, done)
  } })
  const rl = createInterface({ input: process.stdin, output: terminal, terminal: true, historySize: 0 })
  rl.on('SIGINT', () => { activeTask?.abort(); if (!activeTask) rl.close() })
  const credentials = new SessionCredentials()
  const keyring = new Keyring(workspace.root)
  const active = new Map<ProviderId, QualifiedRoute>()
  const liveTested = new Map<ProviderId, string>()
  let rehearsal: CodingRehearsal | undefined
  let selection: ProviderId | undefined
  let mode: 'plan' | 'read-only' = 'plan'
  let activeTask: AbortController | undefined
  let closed = false
  rl.on('close', () => { closed = true; activeTask?.abort() })
  const print = (value: unknown) => process.stdout.write(JSON.stringify(value) + '\n')
  const gate = () => {
    const id = issuer
    const key = id && store.issuer(id)
    if (!id || !key) throw new Fault('QUALIFICATION', 'Select an enrolled, non-revoked issuer')
    return { key, trusted: () => Boolean(store.issuer(id)) }
  }
  const ask = async (label: string, hidden = false) => {
    if (hidden) process.stdout.write(label)
    muted = hidden
    try { return (await rl.question(hidden ? '' : label, { signal })).trim() }
    finally { muted = false; if (hidden) process.stdout.write('\n') }
  }
  const verifyPermit = (provider: ProviderId, envelope: unknown) => {
    const { key, trusted } = gate()
    return QualifiedRoute.verify(envelope, key, { provider, workspace: workspace.root, credentials },
      Date.now(), trusted, model => registryAllows(store, provider, model))
  }
  const setup = async (provider: ProviderId) => {
    const config = join(homedir(), '.config')
    const base = join(config, 'nexcode')
    const dir = join(base, 'issuer')
    const publicPath = join(dir, 'issuer.pub')
    const privatePath = join(dir, 'issuer.pem')
    const defaultPermit = join(dir, 'synthetic-permit.json')
    print({ provider, ...providers[provider], enrolledIssuers: store.issuers(), existingIssuer: existsSync(publicPath),
      existingPermit: existsSync(defaultPermit), mode: 'synthetic-only' })
    const choice = await ask('Issuer fingerprint, existing, or new (blank keeps selection): ')
    if (choice === 'existing') {
      const material = localMetadata(publicPath, workspace.root)
      const { id } = issuerIdentity(material)
      if (!store.issuer(id) && await ask(`Confirm trusted public key ${id}. Type enroll: `) !== 'enroll') return
      issuer = enrollIssuer(store, material)
    } else if (choice === 'new') {
      privateLocation(homedir(), workspace.root)
      for (const folder of [config, base]) {
        mkdirSync(folder, { recursive: true, mode: 0o700 })
        privateLocation(folder, workspace.root)
      }
      const passphrase = await ask('New issuer passphrase (hidden): ', true)
      if (passphrase.length < 12 || passphrase !== await ask('Repeat passphrase (hidden): ', true)) {
        throw new Fault('INPUT', 'Passphrases must match and contain at least 12 characters')
      }
      mkdirSync(dir, { mode: 0o700 })
      issuer = enrollIssuer(store, createIssuerFiles(privatePath, publicPath, passphrase))
    } else if (choice) {
      if (!store.issuer(choice)) throw new Fault('QUALIFICATION', 'Issuer is unknown or revoked')
      issuer = choice
    }
    gate()
    active.clear()
    liveTested.clear()
    selection = undefined
    print({ issuer })
    const source = await ask('Credential source (keyring / hidden / session): ')
    if (source === 'keyring') credentials.set(provider, await keyring.load(provider, signal))
    else if (source === 'hidden') credentials.set(provider, await ask('API key (hidden): ', true))
    else if (source !== 'session') return
    if (!credentials.has(provider)) throw new Fault('AUTH', 'Session credential unavailable')
    const permit = await ask('Permit path, new, or blank for the existing default: ')
    let envelope: unknown
    if (permit === 'new') {
      const account = await ask('Exact account ID: ')
      const model = await ask('Exact reviewed streaming and tool-capable model ID: ')
      const evidence = await ask('Private evidence reference: ')
      if (await ask('Confirm account-level hard no-overage and synthetic data approval. Type attest: ') !== 'attest') return
      const payload = draftSynthetic(provider, workspace.root, credentials, account, model, evidence, Date.now())
      privateLocation(dir, workspace.root)
      envelope = signSynthetic(payload, privatePath, workspace.root, await ask('Issuer passphrase (hidden): ', true))
    } else envelope = JSON.parse(localMetadata(permit || defaultPermit, workspace.root))
    const route = verifyPermit(provider, envelope)
    if (!route.eligible('synthetic')) throw new Fault('QUALIFICATION', 'Synthetic permit required')
    if (permit === 'new') {
      const destination = join(dir, `synthetic-${Date.now()}-permit.json`)
      writeFileSync(destination, JSON.stringify(envelope) + '\n', { flag: 'wx', mode: 0o600 })
      print({ savedPermit: destination })
    }
    print({ signature: 'verified', model: route.model.id, expires: route.expires, quota: store.accountQuota(route.bucket) })
    if (await ask('Allow one model lookup and up to two fixed synthetic inference requests? Type probe: ') !== 'probe') return
    activeTask = new AbortController()
    try {
      print(await qualifySynthetic(route, store, AbortSignal.any([signal, activeTask.signal])))
      liveTested.set(provider, route.model.id)
    } finally { activeTask = undefined }
    if (await ask('Save credential to Secret Service? Type save: ') === 'save') {
      await credentials.store(provider, key => keyring.save(provider, key, signal))
      print({ provider, credential: 'keyring' })
    }
    print({ provider, activated: false, followUp: 'Compare provider dashboard quota and billing with the report' })
  }
  const help = '/setup PROVIDER /status /issuer FINGERPRINT /keyring-save PROVIDER /keyring-load PROVIDER /keyring-remove PROVIDER /add PROVIDER /binding PROVIDER /remove PROVIDER /check-permit PROVIDER PERMIT /validate PROVIDER PERMIT /probe PROVIDER PERMIT /activate PROVIDER PERMIT /deactivate PROVIDER /model PROVIDER|auto /quota /sessions /resume ID /mode plan|read-only /rehearse /approve DIGEST /quit'
  try {
    print({ mode, help, controlled: 'blocked pending host acceptance' })
    while (!closed && !signal.aborted) {
      try {
        const line = (await rl.question('nexcode> ', { signal })).trim()
        if (!line) continue
        if (credentials.contains(line)) throw new Fault('AUTH', 'Credential detected in input')
        const [command, id, permit, ...extra] = line.split(/\s+/)
        if (command === '/quit') break
        if (command === '/setup') {
          if (permit) throw new Fault('INPUT', 'Usage: /setup PROVIDER')
          await setup(providerId(id))
          continue
        }
        if (command === '/help') { print({ help }); continue }
        if (command === '/status') {
          const eligible = new Set([...active].filter(([, route]) => route.eligible('workspace')).map(([provider]) => provider))
          print(providerStatus(credentials, eligible).map(row => {
            const route = active.get(row.id)
            const quota = route ? store.quotaSignal(route.bucket, Date.now()) : undefined
            const state = route && !eligible.has(row.id) ? (route.expires <= Date.now() ? 'expired' : 'revoked-or-disabled') :
              quota?.reasons.includes('cooldown') ? 'rate-limited' : quota?.reasons.includes('quota') ? 'quota-exhausted' :
              row.activated ? 'active' : liveTested.has(row.id) ? 'live-tested' :
              credentials.has(row.id) ? 'credential-configured' : 'disabled'
            return { ...row, state, model: route?.model.id, liveTestedModel: liveTested.get(row.id), quota }
          }))
          continue
        }
        if (command === '/rehearse') {
          rehearsal = new CodingRehearsal()
          print(rehearsal.status())
          continue
        }
        if (command === '/approve') {
          if (!rehearsal) throw new Fault('STATE', 'Start a rehearsal first')
          print(rehearsal.approve(string(id, 64), signal))
          continue
        }
        if (command === '/quota') { print({ accounts: store.quotas(), ...store.quotaDetails() }); continue }
        if (command === '/sessions') { print(store.list(workspace.root)); continue }
        if (command === '/mode') {
          if (id === 'controlled') throw new Fault('SANDBOX_BLOCKED', 'Controlled execution awaits acceptance')
          if (id !== 'plan' && id !== 'read-only') throw new Fault('INVALID_INPUT', 'Select plan or read-only')
          mode = id
          print({ mode })
          continue
        }
        if (command === '/model') {
          selection = id === 'auto' ? undefined : providerId(id)
          if (selection && !active.has(selection)) {
            selection = undefined
            throw new Fault('QUALIFICATION', 'Activate a qualified route before selecting its model')
          }
          print({ preferred: selection ?? 'auto', model: selection ? active.get(selection)?.model.id : undefined })
          continue
        }
        if (command === '/add') {
          const provider = providerId(id)
          if (permit) throw new Fault('INPUT', 'Provide the key only at the hidden prompt')
          credentials.set(provider, await ask('API key (input hidden): ', true))
          active.delete(provider)
          liveTested.delete(provider)
          print({ provider, credential: 'session-only', qualification: 'unverified' })
          continue
        }
        if (command === '/issuer') {
          if (!id || !store.issuer(id)) throw new Fault('QUALIFICATION', 'Issuer is unknown or revoked')
          issuer = id
          active.clear()
          liveTested.clear()
          selection = undefined
          print({ issuer, activated: false })
          continue
        }
        if (['/keyring-save', '/keyring-load', '/keyring-remove'].includes(command)) {
          const provider = providerId(id)
          if (command === '/keyring-save') await credentials.store(provider, key => keyring.save(provider, key, signal))
          if (command === '/keyring-load') {
            credentials.set(provider, await keyring.load(provider, signal))
            active.delete(provider)
            liveTested.delete(provider)
          }
          if (command === '/keyring-remove') {
            await keyring.remove(provider, signal)
            credentials.remove(provider)
            active.delete(provider)
            liveTested.delete(provider)
          }
          print({ provider, keyring: command.slice(9), active: active.has(provider) })
          continue
        }
        if (command === '/binding') {
          const provider = providerId(id)
          const fingerprint = credentials.fingerprint(provider)
          if (!fingerprint) throw new Fault('AUTH', 'Register a session credential first')
          print({ provider, workspace: workspace.root, credentialSha256: fingerprint })
          continue
        }
        if (command === '/remove' || command === '/deactivate') {
          const provider = providerId(id)
          active.delete(provider)
          if (selection === provider) selection = undefined
          if (command === '/remove') { credentials.remove(provider); liveTested.delete(provider) }
          print({ provider, activated: false, credential: credentials.has(provider) ? 'session-only' : 'absent' })
          continue
        }
        if (command === '/check-permit' || command === '/validate' || command === '/probe' || command === '/activate') {
          const provider = providerId(id)
          if (extra.length) throw new Fault('INVALID_INPUT', 'Use a single qualification file path')
          const route = verifyPermit(provider, JSON.parse(localMetadata(string(permit), workspace.root)))
          if (command === '/check-permit') {
            print({ provider, signature: 'verified', scope: route.eligible('synthetic') ? 'synthetic' : 'workspace',
              model: route.model.id, expires: route.expires, connected: false })
            continue
          }
          if (command === '/validate' || command === '/probe') {
            if (!route.eligible('synthetic')) throw new Fault('QUALIFICATION', 'Synthetic qualification required')
            activeTask = new AbortController()
            try {
              const requestSignal = AbortSignal.any([signal, activeTask.signal])
              const adapter = route.adapter(store, 'synthetic')
              if (command === '/probe') {
                const result = await probeInference(adapter, route.model.id, requestSignal)
                liveTested.set(provider, route.model.id)
                print(result)
              }
              else {
                const models = await adapter.discover(requestSignal)
                print({ authenticated: true, eligibleModelVisible: models.some(model => model.id === route.model.id),
                  models: models.map(model => model.id) })
              }
            } finally { activeTask = undefined }
          } else {
            if (!route.eligible('workspace')) throw new Fault('QUALIFICATION', 'Workspace qualification required')
            active.set(provider, route)
            print({ provider, activated: true, model: route.model.id, expires: route.expires })
          }
          continue
        }
        if (command.startsWith('/') && command !== '/resume') throw new Fault('METHOD', 'Unknown chat command')
        const session = command === '/resume' ? store.load(workspace.root, string(id, 100)) :
          store.create(workspace.root, string(line, 2000), active.size ? 'qualified' : 'mock')
        const grants = new Map<Provider, QualifiedRoute>()
        const remote = session.inference === 'qualified'
        if (remote && !active.size) throw new Fault('QUALIFICATION', 'Reactivate qualified routes to resume this session')
        const router = remote ? new Router(Date.now, route => grants.get(route.provider)?.eligible('workspace') === true) :
          mockRouter(workspace.root)
        if (remote) {
          const ordered = [...active.entries()].sort(([a], [b]) => Number(b === selection) - Number(a === selection))
          for (const [, grant] of ordered) {
            if (!grant.eligible('workspace')) continue
            const adapter = grant.adapter(store, 'workspace')
            grants.set(adapter, grant)
            router.register({ provider: adapter, model: grant.model, workspace: workspace.root, evidenceUntil: grant.expires,
              hardFree: true, privacyApproved: true, ranking: { preferred: adapter.id === selection,
                headroom: store.quotaSignal(grant.bucket, Date.now()).headroom,
                measurements: store.routeMeasurements(workspace.root, adapter.id, grant.model.id) },
              availability: () => store.quotaSignal(grant.bucket, Date.now()).reasons, remaining: 0, cooldownUntil: 0, failures: 0 })
          }
        }
        activeTask = new AbortController()
        try {
          const outcome = await new Agent(store, new ReadBroker(workspace), router).run(session, event => {
            print(event)
          }, AbortSignal.any([signal, activeTask.signal]))
          print({ session: outcome.id, state: outcome.state })
        } finally { activeTask = undefined }
      } catch (error) {
        if (closed || signal.aborted) break
        print({ error: publicFault(error) })
      }
    }
  } finally { rl.close(); store.close() }
}
