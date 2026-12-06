import { mkdtemp, mkdir, readFile, readlink, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Fault } from './core.js'
import { SandboxBroker, probeSandbox } from './sandbox.js'
import type { CommandRequest } from './sandbox.js'

export async function verifySandbox(signal: AbortSignal) {
  const probe = await probeSandbox(signal).catch(() => undefined)
  if (!probe || probe.code !== 0 || probe.output !== 'nexcode-sandbox-probe-ok' || probe.stopped) {
    return { status: 'BLOCKED', detail: probe?.output.includes('uid map') ? 'Bubblewrap UID mapping failed' :
      'Bubblewrap could not initialize' }
  }
  const scratch = await mkdtemp(join(tmpdir(), 'nexcode-sandbox-verification-'))
  try {
    const workspace = join(scratch, 'workspace')
    await mkdir(workspace)
    const sentinel = join(scratch, 'host-only')
    await writeFile(join(workspace, 'visible'), 'fixture')
    await writeFile(sentinel, 'host sentinel')
    const networkNamespace = await readlink('/proc/self/ns/net')
    const broker = new SandboxBroker(() => true)
    const request: CommandRequest = { workspace, timeout: 4000, network: false,
      argv: ['/usr/bin/sh', '-ec', [
        'test "$(cat /work/visible)" = fixture',
        'test ! -e "$1"',
        'test "$(readlink /proc/self/ns/net)" != "$2"',
        'test -z "$(ip route show)"',
        'test -z "$(ip -6 route show)"',
        'if touch /work/blocked 2>/dev/null; then exit 1; fi',
        'touch /tmp/available'
      ].join('; '), 'nexcode-sandbox-check', sentinel, networkNamespace] }
    const result = await broker.run(request, broker.approve(request), signal)
    if (result.code !== 0 || result.stopped || await readFile(join(workspace, 'visible'), 'utf8') !== 'fixture') {
      throw new Fault('SANDBOX', 'Fixture failed mount or network acceptance')
    }
    const timeout: CommandRequest = { workspace, timeout: 1000, network: false,
      argv: ['/usr/bin/sh', '-ec', 'sleep 20 & wait'] }
    const timing = await broker.run(timeout, broker.approve(timeout), signal)
    if (timing.stopped !== 'timeout') throw new Fault('SANDBOX', 'Fixture failed timeout acceptance')
    return { status: 'PASS', readOnlyMount: true, hostSentinelHidden: true, isolatedNetwork: true,
      timeout: true, qualification: 'fixture only' }
  } catch (error) {
    return { status: 'FAIL', detail: error instanceof Fault ? error.message : 'Sandbox verification failed' }
  } finally { await rm(scratch, { recursive: true, force: true }) }
}
