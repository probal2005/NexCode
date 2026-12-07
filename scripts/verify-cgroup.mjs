import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = '/sys/fs/cgroup'
const ownGroup = () => readFileSync('/proc/self/cgroup', 'utf8').split('\n').find(line => line.startsWith('0::'))?.slice(3)

async function fixture(broker) {
  const group = ownGroup()
  if (!group || group === '/' || !isAbsolute(group)) throw new Error('Cgroup v2 path missing')
  const path = resolve(root, '.' + group)
  if (!path.startsWith(root + '/')) throw new Error('Cgroup outside the unified hierarchy')
  const read = name => readFileSync(path + '/' + name, 'utf8').trim()
  const [quota, period] = read('cpu.max').split(' ').map(Number)
  if (read('memory.max') !== '134217728' || read('pids.max') !== '24' || !period || quota / period !== 0.25) {
    throw new Error('Disposable unit limits differ from the requested policy')
  }
  if (broker) {
    const { verifyBrokerCgroup } = await import('../dist/verify-local.js')
    try { await verifyBrokerCgroup(group, AbortSignal.timeout(24000)) }
    catch (error) {
      if (error?.code === 'SANDBOX_BLOCKED') {
        console.log(JSON.stringify({ blocked: 'Bubblewrap is unavailable inside the disposable cgroup' }))
        return
      }
      throw error
    }
  }
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], {
    detached: true, stdio: 'ignore', env: { PATH: '/usr/bin:/bin' }
  })
  await new Promise((done, fail) => { child.once('spawn', done); child.once('error', fail) })
  const groupOfChild = readFileSync(`/proc/${child.pid}/cgroup`, 'utf8').split('\n').find(line => line.startsWith('0::'))?.slice(3)
  if (groupOfChild !== group || Number(read('pids.current')) < 2 || Number(read('memory.current')) < 1) {
    child.kill()
    throw new Error('Descendant aggregate membership or accounting unavailable')
  }
  const start = readFileSync(`/proc/${child.pid}/stat`, 'utf8').split(') ').at(-1).split(' ')[19]
  child.unref()
  console.log(JSON.stringify({ group, pid: child.pid, start }))
}

async function main() {
  if (process.argv[2] === '--fixture') return fixture(process.argv[3] === '--broker')
  const broker = process.argv[2] === '--broker'
  if (!ownGroup() || !existsSync(root + '/cgroup.controllers') || !existsSync('/usr/bin/systemd-run')) {
    console.log('BLOCKED: unified cgroup v2 and systemd user services are required')
    process.exitCode = 3
    return
  }
  const unit = 'nexcode-cgroup-' + randomUUID()
  let output
  try {
    output = execFileSync('/usr/bin/systemd-run', ['--user', '--wait', '--pipe', '--quiet', '--collect',
      '--unit', unit, '-p', 'MemoryMax=128M', '-p', 'TasksMax=24', '-p', 'CPUQuota=25%',
      '-p', 'KillMode=control-group', '-p', 'RuntimeMaxSec=32',
      process.execPath, fileURLToPath(import.meta.url), '--fixture', ...(broker ? ['--broker'] : [])], { encoding: 'utf8', timeout: 40000, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    const message = String(error.stderr ?? '')
    if (/Failed to connect|Permission denied|not supported|Failed to start transient|Failed to set up/i.test(message)) {
      console.log('BLOCKED: the user systemd manager or cgroup controllers are unavailable')
      process.exitCode = 3
      return
    }
    throw error
  }
  const result = JSON.parse(output.trim())
  if (result.blocked) {
    console.log('BLOCKED: ' + result.blocked)
    process.exitCode = 3
    return
  }
  const proc = `/proc/${result.pid}/stat`
  for (let i = 0; i < 20 && existsSync(proc); i++) {
    const start = readFileSync(proc, 'utf8').split(') ').at(-1).split(' ')[19]
    if (start !== result.start) break
    if (i === 19) throw new Error('Detached child remained after the disposable unit stopped')
    await new Promise(done => setTimeout(done, 100))
  }
  console.log('PASS: disposable cgroup memory, CPU and process limits, descendant accounting and teardown')
  console.log(broker ? 'PASS: actual broker disposable CPU throttling, task ceiling, descendant membership, cancellation, filesystem and network isolation' :
    'Production dispatch remains gated. This command does not exercise the application broker.')
}

try { await main() }
catch { console.error('FAIL: disposable cgroup limits, accounting or teardown could not be verified'); process.exitCode = 1 }
