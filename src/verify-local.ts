import { randomUUID } from 'node:crypto'
import { constants, renameSync, symlinkSync } from 'node:fs'
import { mkdir, mkdtemp, open, readFile, readdir, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Fault } from './core.js'
import { Keyring } from './keyring.js'
import { NativeEdits } from './native-edits.js'
import { SandboxBroker, launch, probeSandbox, sandboxFlags } from './sandbox.js'
import type { CommandRequest } from './sandbox.js'
import { Store } from './store.js'

type Check = { check: string; status: 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT TESTED'; detail: string }

function requireFixture(value: unknown, message: string): asserts value {
  if (!value) throw new Fault('VERIFY', message)
}

async function conflict(action: () => Promise<unknown>) {
  try { await action() } catch (error) {
    if (error instanceof Fault && error.code === 'EDIT_CONFLICT') return
    throw error
  }
  throw new Fault('VERIFY', 'Native mutation accepted changed filesystem state')
}

async function mutationRace(fixture: string, signal: AbortSignal) {
  // Force a real file layout change at the journal boundary instead of relying on scheduler timing.
  const root = join(fixture, 'mutation')
  const outside = join(fixture, 'outside')
  const parent = join(root, 'parent')
  await mkdir(parent, { recursive: true })
  await mkdir(outside)
  await writeFile(join(parent, 'data'), 'original')
  await writeFile(join(outside, 'data'), 'sentinel')
  const store = new Store(join(fixture, 'state'), root)
  const writer = new NativeEdits(root, store, event => {
    if (event === 'parked') {
      renameSync(parent, join(root, 'reparented'))
      symlinkSync(outside, parent)
    }
  })
  try {
    const plan = await writer.preview([{ kind: 'replace', path: 'parent/data', text: 'approved' }])
    await conflict(() => writer.apply(plan.id, plan.digest, signal))
    await conflict(() => writer.rollback(plan.id, plan.digest, signal))
    requireFixture(await readFile(join(outside, 'data'), 'utf8') === 'sentinel', 'External sentinel changed')
    requireFixture(await readFile(join(root, '.nexcode-edits', plan.id + '-0-b'), 'utf8') === 'original',
      'Original recovery bytes did not survive the conflict')
  } finally { writer.close(); store.close() }
}

type ProcessIdentity = { pid: string; started: string; state: string }

async function processIdentity(pid: string): Promise<ProcessIdentity | undefined> {
  try {
    const stat = await readFile(`/proc/${pid}/stat`, 'utf8')
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    return { pid, started: fields[19], state: fields[0] }
  } catch { return undefined }
}

async function markedTree(marker: string) {
  const entries = (await readdir('/proc')).filter(name => /^\d+$/.test(name))
  const groups = await Promise.all(entries.map(async pid => {
    try {
      const args = (await readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0')
      if (args[0] !== '/usr/bin/sh' || args[3] !== marker) return []
      const childIds = (await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8')).trim().split(/\s+/)
        .filter(id => /^\d+$/.test(id))
      return (await Promise.all([pid, ...childIds].map(processIdentity))).filter(item => item !== undefined)
    } catch { return [] }
  }))
  return groups.find(group => group.length >= 2) ?? []
}

async function processTree(workspace: string, signal: AbortSignal, observe?: (pids: string[]) => Promise<void>) {
  const marker = 'nexcode-acceptance-' + randomUUID()
  const stop = new AbortController()
  const broker = new SandboxBroker(() => true)
  const request: CommandRequest = { workspace, timeout: 10000, network: false,
    argv: ['/usr/bin/sh', '-ec', 'setsid /usr/bin/sh -c "sleep 25 & wait" "$1" & wait', 'fixture', marker] }
  const running = broker.run(request, broker.approve(request), AbortSignal.any([signal, stop.signal]))
    .then(result => ({ result }), error => ({ error }))
  let seen: ProcessIdentity[] = []
  let outcome: Awaited<typeof running> | undefined
  try {
    for (let attempt = 0; attempt < 50 && !seen.length; attempt++) {
      seen = await markedTree(marker)
      if (!seen.length) await delay(80, undefined, { signal })
    }
    if (seen.length && observe) await observe(seen.map(item => item.pid))
  } finally {
    stop.abort()
    outcome = await running
  }
  if ('error' in outcome) throw outcome.error
  requireFixture(seen.length >= 2 && outcome.result.stopped === 'cancelled',
    'Detached sandbox shell and its child were not both observed before cancellation')
  for (let attempt = 0; attempt < 20; attempt++) {
    const current = await Promise.all(seen.map(item => processIdentity(item.pid)))
    if (!current.some((item, index) => item && item.started === seen[index].started &&
      item.state !== 'Z' && item.state !== 'X')) return
    await delay(50, undefined, { signal })
  }
  throw new Fault('VERIFY', 'Detached sandbox descendant survived cancellation')
}

async function resourceLimits(workspace: string, signal: AbortSignal) {
  const broker = new SandboxBroker(() => true)
  const request: CommandRequest = { workspace, timeout: 4000, network: false,
    argv: ['/usr/bin/cat', '/proc/self/limits'] }
  const result = await broker.run(request, broker.approve(request), signal)
  requireFixture(result.code === 0 && !result.stopped &&
    /^Max cpu time\s+10\s+10\b/m.test(result.output) &&
    /^Max address space\s+1073741824\s+1073741824\b/m.test(result.output) &&
    /^Max open files\s+128\s+128\b/m.test(result.output), 'Sandbox process limits did not match the broker policy')
}

async function writableFixture(fixture: string, workspace: string, signal: AbortSignal) {
  const sentinel = join(fixture, 'host-only')
  await writeFile(sentinel, 'outside')
  await symlink(sentinel, join(workspace, 'escape'))
  const dir = await open(workspace, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
  try {
    // Writable descriptor mounting exists only here, with fixed code and a newly created fixture.
    const result = await launch('/usr/bin/bwrap', [...sandboxFlags(), '--bind-fd', '3', '/work',
      '--chdir', '/work', '--', '/usr/bin/sh', '-ec',
      'printf fixture > allowed; test ! -e "$1"; if printf escaped > escape 2>/dev/null; then exit 1; fi',
      'fixture', sentinel], signal, 4000, dir.fd)
    requireFixture(result.code === 0 && !result.stopped &&
      await readFile(join(workspace, 'allowed'), 'utf8') === 'fixture' &&
      await readFile(sentinel, 'utf8') === 'outside', 'Writable descriptor fixture did not contain mutations')
  } finally { await dir.close() }
}

async function keyringFixture(fixture: string, signal: AbortSignal) {
  const keyring = new Keyring(fixture)
  const sample = 'nexcode-synthetic-' + randomUUID()
  const control = 'nexcode-control-' + randomUUID()
  let saved = false, controlSaved = false
  try {
    try { await keyring.save('groq', sample, signal); saved = true }
    catch { throw new Fault('KEYRING_BLOCKED', 'Unlock Secret Service and install libsecret-tools') }
    await keyring.save('cloudflare', control, signal)
    controlSaved = true
    requireFixture(await keyring.load('groq', signal) === sample, 'NexCode keyring read did not match')
    await keyring.remove('groq', signal)
    saved = false
    let missing = false
    try { await keyring.load('groq', signal) } catch { missing = true }
    requireFixture(missing && await keyring.load('cloudflare', signal) === control,
      'Deleted item remained visible or Secret Service was unavailable')
  } finally {
    try { if (saved) await keyring.remove('groq', AbortSignal.timeout(6000)) }
    finally { if (controlSaved) await keyring.remove('cloudflare', AbortSignal.timeout(6000)) }
  }
}

export async function verifyBrokerCgroup(group: string, signal: AbortSignal) {
  const membership = await readFile('/proc/self/cgroup', 'utf8')
  const controllerRoot = '/sys/fs/cgroup'
  const controller = resolve(controllerRoot, '.' + group)
  if (!controller.startsWith(controllerRoot + '/') || !membership.split('\n').includes('0::' + group)) {
    throw new Fault('SANDBOX_BLOCKED', 'Broker fixture must run within its assigned cgroup')
  }
  const probe = await probeSandbox(signal)
  if (probe.code !== 0 || probe.output !== 'nexcode-sandbox-probe-ok' || probe.stopped) {
    throw new Fault('SANDBOX_BLOCKED', 'Bubblewrap did not initialize inside the disposable cgroup')
  }
  const fixture = await mkdtemp(join(tmpdir(), 'nexcode-broker-cgroup-'))
  try {
    const workspace = join(fixture, 'workspace')
    const sentinel = join(fixture, 'host-only')
    await mkdir(workspace)
    await writeFile(sentinel, 'private fixture')
    await writeFile(join(workspace, 'visible'), 'disposable fixture')
    const broker = new SandboxBroker(() => true)
    const request: CommandRequest = { workspace, timeout: 4000, network: false,
      argv: ['/usr/bin/sh', '-ec',
        'test -r /work/visible; test ! -e "$1"; test ! -e /sys/fs/cgroup/cgroup.procs; if touch /work/mutation 2>/dev/null; then exit 1; fi; network=$(readlink /proc/self/ns/net); test -n "$network"; test "$network" != "$2"',
        'fixture', sentinel, await readlink('/proc/self/ns/net')] }
    const result = await broker.run(request, broker.approve(request), signal)
    requireFixture(result.code === 0 && !result.stopped, 'Broker fixture failed filesystem or network containment')
    await resourceLimits(workspace, signal)
    async function counter(file: string, key: string) {
      const contents = await readFile(join(controller, file), 'utf8')
      const row = contents.split('\n').find(line => line.startsWith(key + ' '))
      const value = Number(row?.split(/\s+/)[1])
      requireFixture(Number.isSafeInteger(value) && value >= 0, 'Invalid cgroup accounting counter')
      return value
    }
    const throttleBefore = await counter('cpu.stat', 'nr_throttled')
    const busy: CommandRequest = { workspace, timeout: 2500, network: false,
      argv: ['/usr/bin/sh', '-ec', 'exec /usr/bin/yes > /dev/null'] }
    const throttled = await broker.run(busy, broker.approve(busy), signal)
    requireFixture(throttled.stopped === 'timeout' && await counter('cpu.stat', 'nr_throttled') > throttleBefore,
      'Fixed CPU saturation fixture did not observe scheduler throttling')
    const tasksBefore = await counter('pids.events', 'max')
    const tasks: CommandRequest = { workspace, timeout: 2500, network: false,
      argv: ['/usr/bin/sh', '-ec', 'i=0; while [ "$i" -lt 32 ]; do /usr/bin/sleep 8 & i=$((i+1)); done; wait'] }
    await broker.run(tasks, broker.approve(tasks), signal)
    requireFixture(await counter('pids.events', 'max') > tasksBefore, 'Bounded task fixture did not observe process-limit enforcement')
    await processTree(workspace, signal, async pids => {
      for (const pid of pids) {
        const membership = await readFile(`/proc/${pid}/cgroup`, 'utf8')
        requireFixture(membership.split('\n').includes('0::' + group), 'Broker descendant left the service cgroup')
      }
    })
  } finally { await rm(fixture, { recursive: true, force: true }) }
}

export async function verifyLocal(signal: AbortSignal) {
  const fixture = await mkdtemp(join(tmpdir(), 'nexcode-ubuntu-acceptance-'))
  const checks: Check[] = []
  async function check(name: string, detail: string, run: () => Promise<unknown>) {
    try {
      signal.throwIfAborted()
      await run()
      checks.push({ check: name, status: 'PASS', detail })
    } catch (error) {
      checks.push({ check: name, status: error instanceof Fault && error.code.endsWith('_BLOCKED') ? 'BLOCKED' : 'FAIL',
        detail: error instanceof Fault ? error.message : 'Fixture could not complete' })
    }
  }
  try {
    const workspace = join(fixture, 'sandbox')
    await mkdir(workspace)
    await check('Native mutation conflict', 'Publish and rollback refused a reparented path while preserving recovery bytes', () => mutationRace(fixture, signal))
    await check('NexCode Secret Service round trip', 'Synthetic items saved, loaded and removed using NexCode Keyring', () => keyringFixture(fixture, signal))
    const probe = await probeSandbox(signal).catch(() => undefined)
    const ready = probe?.code === 0 && probe.output === 'nexcode-sandbox-probe-ok' && !probe.stopped
    const detail = probe?.output.includes('uid map') ? 'Bubblewrap UID mapping failed' : 'Bubblewrap did not initialize'
    if (ready) {
      await check('Sandbox process tree', 'Observed a detached descendant and verified teardown after cancellation', () => processTree(workspace, signal))
      await check('Sandbox resource limits', 'Per-process CPU, address-space and descriptor limits match policy', () => resourceLimits(workspace, signal))
      await check('Writable fixture containment', 'Writable descriptor accepted only in the disposable workspace; external sentinel preserved',
        () => writableFixture(fixture, workspace, signal))
    } else {
      for (const name of ['Sandbox process tree', 'Sandbox resource limits', 'Writable fixture containment']) {
        checks.push({ check: name, status: 'BLOCKED', detail })
      }
    }
    checks.push({ check: 'Aggregate resource isolation', status: 'NOT TESTED', detail: 'Per-process limits do not verify aggregate cgroup accounting' })
    checks.push({ check: 'Live provider qualification', status: 'NOT TESTED', detail: 'This command makes no provider requests' })
    return { checks, productionEnabled: false }
  } finally { await rm(fixture, { recursive: true, force: true }) }
}
