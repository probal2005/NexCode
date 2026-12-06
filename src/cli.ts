#!/usr/bin/env node
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { Agent, mockRouter } from './agent.js'
import { chat, providerStatus } from './chat.js'
import { enrollIssuer, localMetadata } from './trust.js'
import { catalog, discover, installRegistry, publicSources, sourceId } from './catalog.js'
import { benchmark } from './benchmark.js'
import { classifyTask, scoreRoute } from './routing.js'
import { dispatchMcp, LocalMcpBroker } from './mcp.js'
import { gitRehearsal } from './git-rehearsal.js'
import { inspectExtension } from './extensions.js'
import { repositoryContext, taskMode, taskSteps } from './intelligence.js'
import { doctor } from './doctor.js'
import { ReadBroker } from './broker.js'
import { Fault, fields, log, publicFault, string } from './core.js'
import type { Emit } from './core.js'
import { Store } from './store.js'
import { verifySandbox } from './verify-sandbox.js'
import { verifyLocal } from './verify-local.js'
import { verifyEdits } from './verify-edits.js'
import { CodingRehearsal } from './rehearsal.js'
import { Workspace } from './workspace.js'

type Write = (line: string) => void
const write: Write = line => { process.stdout.write(line + '\n') }
const stderr: Write = line => { process.stderr.write(line + '\n') }
const json = (value: unknown) => write(JSON.stringify(value))

function openStore(directory: string, workspace: Workspace) {
  return new Store(directory, workspace.root)
}

async function invoke(method: string, value: unknown, workspace: Workspace, directory: string,
  signal: AbortSignal, emit: Emit) {
  switch (method) {
    case 'v1.diagnostics': fields(value, []); return doctor(workspace.root, path => new Workspace(path), signal)
    case 'v1.providers': fields(value, []); return providerStatus()
    case 'v1.inventory': fields(value, []); return workspace.inventory(signal)
    case 'v2.mcp.tools': {
      return dispatchMcp(new LocalMcpBroker(workspace, entry => stderr(JSON.stringify(entry))), 'tools/list', value, signal)
    }
    case 'v2.mcp.call': {
      return await dispatchMcp(new LocalMcpBroker(workspace, entry => stderr(JSON.stringify(entry))), 'tools/call', value, signal)
    }
    case 'v2.git.history': fields(value, []); return workspace.gitHistory(signal)
    case 'v1.git': fields(value, []); return workspace.gitInfo(signal)
    case 'v1.diff.worktree': return workspace.worktreeDiff(string(fields(value, ['path']).path, 512), signal)
    case 'v1.diff': return workspace.stagedDiff(string(fields(value, ['path']).path, 512), signal)
    case 'v1.map': return workspace.map(string(fields(value, ['goal']).goal, 2000), signal)
    case 'v1.read': return workspace.read(string(fields(value, ['path']).path, 512), signal)
    case 'v1.search': return workspace.search(string(fields(value, ['query']).query, 120), signal)
    case 'v2.agent.task':
    case 'v2.repository.context':
    case 'v2.providers.catalog':
    case 'v2.providers.inspect':
    case 'v2.providers.models':
    case 'v2.providers.discover':
    case 'v2.providers.discoveryHistory':
    case 'v2.registry.install':
    case 'v2.registry.history':
    case 'v2.providers.quotas':
    case 'v2.routing.explain':
    case 'v2.routing.history':
    case 'v2.benchmark.history':
    case 'v2.benchmark':
    case 'v1.trust.list':
    case 'v1.sessions':
    case 'v1.quota':
    case 'v1.plan':
    case 'v1.resume':
    case 'v1.session':
    case 'v1.memory.list':
    case 'v1.memory.add':
    case 'v1.memory.delete': break
    default: throw new Fault('METHOD', 'Unknown method')
  }
  const store = openStore(directory, workspace)
  try {
    if (method.startsWith('v2.')) {
      switch (method) {
        case 'v2.repository.context':
          return await repositoryContext(workspace, store, string(fields(value, ['goal']).goal, 2000), signal)
        case 'v2.agent.task': {
          const input = fields(value, ['goal', 'mode'])
          const goal = string(input.goal, 2000)
          const mode = taskMode(input.mode)
          const session = store.create(workspace.root, goal, 'mock', mode)
          const broker = new ReadBroker(workspace, (query, request) => repositoryContext(workspace, store, query, request), mode)
          const task = await new Agent(store, broker, mockRouter(workspace.root, session.mode)).run(session, emit, signal)
          return { ...task, plan: taskSteps(mode), execution: 'read-only-mock' }
        }
        case 'v2.providers.catalog': fields(value, []); return catalog(store)
        case 'v2.providers.inspect':
        case 'v2.providers.models': {
          const id = string(fields(value, ['id']).id, 60)
          const row = catalog(store).providers.find(provider => provider.id === id)
          if (!row) throw new Fault('NOT_FOUND', 'Provider not found')
          return method.endsWith('.models') ? { id, state: row.state, models: row.models } : row
        }
        case 'v2.providers.discover': {
          const source = fields(value, ['source']).source
          if (source !== undefined && (typeof source !== 'string' || !sourceId(source))) {
            throw new Fault('INVALID_INPUT', 'Use a built-in discovery source ID')
          }
          const sources = Object.keys(publicSources).filter(sourceId)
          return await discover(store, source ? sources.filter(id => id === source) : sources, signal)
        }
        case 'v2.providers.discoveryHistory': {
          fields(value, [])
          return store.discoveryHistory().map(({ body, ...row }) => ({ ...row,
            refreshAfter: Number(row.timestamp) + 7 * 86400000, candidates: JSON.parse(String(body)) }))
        }
        case 'v2.registry.install': return installRegistry(store, fields(value, ['envelope']).envelope)
        case 'v2.registry.history': fields(value, []); return store.registryHistory()
        case 'v2.providers.quotas': fields(value, []); return { accounts: store.quotas(), ...store.quotaDetails() }
        case 'v2.routing.history': fields(value, []); return store.routeHistory(workspace.root).map(({ body, ...row }) =>
          ({ ...row, ...JSON.parse(String(body)) }))
        case 'v2.routing.explain': {
          const input = fields(value, ['goal', 'weights'])
          const task = classifyTask(string(input.goal, 2000))
          const weights = input.weights === undefined ? undefined :
            fields(input.weights, ['preference', 'latency', 'reliability', 'taskSuccess', 'quota'])
          const names = ['preference', 'latency', 'reliability', 'taskSuccess', 'quota'] as const
          if (weights && !names.every(key => typeof weights[key] === 'number')) throw new Fault('INVALID_INPUT', 'Supply all numeric weights')
          const active = mockRouter(workspace.root)
          return { task, mock: active.explain(workspace.root, [{ role: 'user', text: String(input.goal) }],
            weights as Parameters<typeof scoreRoute>[2]),
            remote: catalog(store).providers.map(row => ({ provider: row.id, eligible: false,
              reason: row.state === 'verified-metadata' ? 'No account qualification in this diagnostic session' : row.state })) }
        }
        case 'v2.benchmark.history': fields(value, []); return store.benchmarkHistory()
        case 'v2.benchmark': {
          fields(value, [])
          const report = await benchmark(signal)
          store.saveBenchmark(report)
          return report
        }
      }
    }
    if (method === 'v1.trust.list') { fields(value, []); return store.issuers() }
    if (method === 'v1.sessions') { fields(value, []); return store.list(workspace.root) }
    if (method === 'v1.quota') { fields(value, []); return store.quotas() }
    if (method === 'v1.memory.add') return { id: store.remember(workspace.root, string(fields(value, ['text']).text, 4000)) }
    if (method === 'v1.memory.list') {
      const query = fields(value, ['query']).query
      return store.memory(workspace.root, query === undefined ? undefined : string(query, 120))
    }
    if (method === 'v1.memory.delete') return { deleted: store.forget(workspace.root, string(fields(value, ['id']).id, 100)) }
    if (method === 'v1.session') {
      const session = store.load(workspace.root, string(fields(value, ['id']).id, 100))
      return session.mode ? { ...session, plan: taskSteps(session.mode), execution: 'read-only-mock' } : session
    }
    const session = method === 'v1.plan' ?
      store.create(workspace.root, string(fields(value, ['goal']).goal, 2000)) :
      store.load(workspace.root, string(fields(value, ['id']).id, 100))
    if (session.inference === 'qualified') throw new Fault('QUALIFICATION', 'Resume this session in qualified chat')
    const broker = new ReadBroker(workspace, session.mode ?
      (query, request) => repositoryContext(workspace, store, query, request) : undefined, session.mode)
    const task = await new Agent(store, broker, mockRouter(workspace.root, session.mode)).run(session, emit, signal)
    return task.mode ? { ...task, plan: taskSteps(task.mode), execution: 'read-only-mock' } : task
  } finally { store.close() }
}

async function rpc(workspace: Workspace, directory: string, processSignal: AbortSignal) {
  let rehearsal: CodingRehearsal | undefined
  async function runRequest(method: string, params: unknown, signal: AbortSignal, emit: Emit) {
    if (method === 'v1.rehearsal.start') {
      fields(params, [])
      rehearsal = new CodingRehearsal()
      return rehearsal.status()
    }
    if (method === 'v2.rehearsal.rollback') {
      fields(params, [])
      if (!rehearsal) throw new Fault('STATE', 'Start a disposable rehearsal first')
      return rehearsal.rollback(signal)
    }
    if (method === 'v1.rehearsal.approve') {
      const digest = string(fields(params, ['digest']).digest, 64)
      if (!rehearsal) throw new Fault('STATE', 'Start a disposable rehearsal first')
      return rehearsal.approve(digest, signal)
    }
    return invoke(method, params, workspace, directory, signal, emit)
  }
  type Id = string | number
  const active = new Map<Id, { controller: AbortController; job: Promise<void> }>()
  function error(id: Id | null, code: number, message: string, data?: unknown) {
    json({ jsonrpc: '2.0', id, error: { code, message, data } })
  }
  function dispatch(line: string) {
    let parsed: unknown
    try { parsed = JSON.parse(line) }
    catch { error(null, -32700, 'Parse error'); return }
    let id: Id | null = null
    let request: Record<string, unknown>
    try {
      request = fields(parsed, ['jsonrpc', 'id', 'method', 'params'])
      if (typeof request.id === 'string' || typeof request.id === 'number') id = request.id
      if (request.jsonrpc !== '2.0' || typeof request.method !== 'string' ||
          ('id' in request && request.id !== null && id === null)) throw new Fault('INVALID_INPUT', 'Invalid request')
      if (request.method === 'v1.cancel') {
        const target = fields(request.params, ['id']).id
        if (typeof target !== 'string' && typeof target !== 'number') throw new Fault('INVALID_INPUT', 'Invalid cancellation id')
        const job = active.get(target)
        job?.controller.abort()
        if ('id' in request) json({ jsonrpc: '2.0', id, result: { cancelled: Boolean(job) } })
        return
      }
      if (!('id' in request)) return
      if (id === null || active.has(id) || active.size >= 8) throw new Fault('INVALID_INPUT', 'Request id unavailable')
    } catch {
      error(id, -32600, 'Invalid request')
      return
    }
    const key = id
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, processSignal])
    const job = runRequest(String(request.method), request.params ?? {}, signal,
      event => json({ jsonrpc: '2.0', method: 'v1.event', params: { requestId: key, event } }))
      .then(result => json({ jsonrpc: '2.0', id: key, result }))
      .catch(reason => {
        const info = publicFault(reason)
        error(key, info.code === 'METHOD' ? -32601 : info.code === 'INVALID_INPUT' ? -32602 : -32000,
          info.message, { code: info.code })
      }).finally(() => { active.delete(key) })
    active.set(key, { controller, job })
  }

  // Frame stdin incrementally so an unterminated oversized line cannot grow an unbounded buffer.
  const input = process.stdin
  input.setEncoding('utf8')
  let buffer = ''
  let discarding = false
  for await (const chunk of input) {
    if (processSignal.aborted) break
    for (const piece of String(chunk).match(/[^\n]*\n|[^\n]+/g) ?? []) {
      const complete = piece.endsWith('\n')
      if (!discarding) {
        buffer += piece
        if (Buffer.byteLength(buffer) > 65536) {
          error(null, -32600, 'Request frame exceeds limit')
          buffer = ''
          discarding = true
        } else if (complete && buffer.trim()) dispatch(buffer)
      }
      if (complete) { buffer = ''; discarding = false }
    }
  }
  if (!discarding && buffer.trim() && !processSignal.aborted) dispatch(buffer)
  await Promise.all([...active.values()].map(item => item.job))
}

const methods: Record<string, { method: string; argument?: string }> = {
  'mcp-tools': { method: 'v2.mcp.tools' },
  'git-history': { method: 'v2.git.history' },
  'repo-context': { method: 'v2.repository.context', argument: 'goal' },
  catalog: { method: 'v2.providers.catalog' }, 'provider-inspect': { method: 'v2.providers.inspect', argument: 'id' },
  'model-list': { method: 'v2.providers.models', argument: 'id' }, discover: { method: 'v2.providers.discover', argument: 'source' },
  'discovery-history': { method: 'v2.providers.discoveryHistory' }, 'registry-history': { method: 'v2.registry.history' },
  'quota-details': { method: 'v2.providers.quotas' }, 'route-explain': { method: 'v2.routing.explain', argument: 'goal' },
  'route-history': { method: 'v2.routing.history' }, 'benchmark-history': { method: 'v2.benchmark.history' }, benchmark: { method: 'v2.benchmark' },
  'trust-list': { method: 'v1.trust.list' }, 'provider-status': { method: 'v1.providers' }, quota: { method: 'v1.quota' },
  sessions: { method: 'v1.sessions' }, inventory: { method: 'v1.inventory' }, git: { method: 'v1.git' }, diff: { method: 'v1.diff', argument: 'path' },
  'diff-worktree': { method: 'v1.diff.worktree', argument: 'path' },
  map: { method: 'v1.map', argument: 'goal' }, read: { method: 'v1.read', argument: 'path' },
  search: { method: 'v1.search', argument: 'query' }, plan: { method: 'v1.plan', argument: 'goal' },
  resume: { method: 'v1.resume', argument: 'id' }, session: { method: 'v1.session', argument: 'id' },
  'memory-list': { method: 'v1.memory.list', argument: 'query' },
  'memory-add': { method: 'v1.memory.add', argument: 'text' }, 'memory-delete': { method: 'v1.memory.delete', argument: 'id' }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true, options: {
      workspace: { type: 'string', short: 'w' }, mode: { type: 'string' }, 'data-dir': { type: 'string' },
      'trust-key': { type: 'string' }, events: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }
    }
  })
  const [command, argument, ...extra] = positionals
  if (!command || values.help || command === 'help') {
    write('Usage: nexcode [--workspace DIR] [--data-dir DIR] [--events] COMMAND [ARG]')
    write('Commands: task, repo-context, git-history, git-rehearse, mcp-tools, mcp-call, extension-inspect, doctor, verify-local, verify-edits, verify-sandbox, chat, trust-add, trust-list, trust-revoke, provider-status, quota, sessions, inventory, git, diff, diff-worktree, map, read, search, plan, resume, session, memory-list, memory-add, memory-delete, rpc')
    write('Provider commands: catalog, provider-inspect, model-list, discover, discovery-history, registry-install, registry-history, route-explain, route-history, quota-details, benchmark, benchmark-history')
    return
  }
  if (extra.length || (['doctor', 'verify-local', 'verify-edits', 'verify-sandbox', 'chat', 'rpc'].includes(command) && argument !== undefined)) throw new Fault('INVALID_INPUT', 'Unexpected positional arguments')
  const selected = values.workspace ?? process.cwd()
  if (command === 'verify-local') {
    const result = await verifyLocal(AbortSignal.timeout(55000))
    json(result)
    if (result.checks.some(check => check.status === 'FAIL')) process.exitCode = 1
    else if (result.checks.some(check => check.status === 'BLOCKED')) process.exitCode = 3
    return
  }
  if (command === 'verify-sandbox') {
    const result = await verifySandbox(AbortSignal.timeout(30000))
    json(result)
    if (result.status !== 'PASS') process.exitCode = result.status === 'BLOCKED' ? 3 : 1
    return
  }
  if (command === 'verify-edits') { json(await verifyEdits(AbortSignal.timeout(30000))); return }
  if (command === 'doctor') { json(await doctor(selected, path => new Workspace(path), AbortSignal.timeout(15000))); return }
  const workspace = new Workspace(selected)
  const directory = values['data-dir'] ?? join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'nexcode')
  const controller = new AbortController()
  const interrupt = () => {
    controller.abort()
    if (command === 'rpc') process.stdin.destroy()
  }
  process.once('SIGINT', interrupt)
  try {
    if (command === 'registry-install') {
      const store = openStore(directory, workspace)
      try { json(installRegistry(store, JSON.parse(localMetadata(string(argument), workspace.root, 524288)))) }
      finally { store.close() }
      return
    }
    if (command === 'trust-add' || command === 'trust-revoke') {
      const value = string(argument)
      const store = openStore(directory, workspace)
      try {
        if (command === 'trust-add') json({ issuer: enrollIssuer(store, localMetadata(value, workspace.root)) })
        else {
          if (!/^[0-9a-f]{64}$/.test(value)) throw new Fault('INVALID_INPUT', 'Invalid issuer fingerprint')
          json({ revoked: store.revokeIssuer(value) })
        }
      } finally { store.close() }
      return
    }
    if (command === 'chat') return await chat(workspace, directory, values['trust-key'], controller.signal)
    if (command === 'rpc') return await rpc(workspace, directory, controller.signal)
    if (command === 'git-rehearse') {
      json(await gitRehearsal(argument, controller.signal))
      return
    }
    if (command === 'mcp-call') {
      json(await invoke('v2.mcp.call', { name: string(argument, 64), arguments: {} }, workspace, directory,
        controller.signal, () => {}))
      return
    }
    if (command === 'extension-inspect') {
      json(inspectExtension(JSON.parse(localMetadata(string(argument), workspace.root))))
      return
    }
    if (command === 'task') {
      const task = await invoke('v2.agent.task', { goal: argument, mode: values.mode ?? 'plan' }, workspace, directory,
        controller.signal, event => { if (values.events) json(event) })
      json(task)
      return
    }
    const entry = Object.hasOwn(methods, command) ? methods[command] : undefined
    if (!entry || (!entry.argument && argument !== undefined)) throw new Fault('METHOD', 'Unknown command or unexpected argument')
    const args = entry.argument && argument !== undefined ? { [entry.argument]: argument } : {}
    const result = await invoke(entry.method, args, workspace, directory, controller.signal, event => {
      if (values.events) json(event)
    })
    json(result)
    if (result && typeof result === 'object' && 'state' in result) {
      if (result.state === 'paused') process.exitCode = 3
      if (result.state === 'failed') process.exitCode = 1
    }
  } finally {
    process.removeListener('SIGINT', interrupt)
    workspace.close()
  }
}

void main().catch(error => {
  const argsError = (error as NodeJS.ErrnoException)?.code?.startsWith('ERR_PARSE_ARGS')
  const info = argsError ? { code: 'INVALID_INPUT', message: 'Invalid CLI option' } : publicFault(error)
  log(stderr, 'startup_failed')
  stderr(JSON.stringify(info))
  process.exitCode = info.code === 'INVALID_INPUT' || info.code === 'METHOD' ? 2 : 1
})
