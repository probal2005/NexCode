import { spawn } from 'node:child_process'
import { closeSync, constants, fstatSync, lstatSync, openSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Fault, string } from './core.js'

export type CommandResult = { code: number | null; output: string; stopped?: 'cancelled' | 'timeout' | 'limit' }
export type Launch = (file: string, args: string[], signal: AbortSignal, timeout: number, directoryFd?: number) => Promise<CommandResult>

export const launch: Launch = (file, args, signal, timeout, directoryFd) => {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { env: { PATH: '/usr/bin:/bin', LANG: 'C' }, detached: true,
      stdio: directoryFd === undefined ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe', directoryFd] })
    const chunks: Buffer[] = []
    let bytes = 0
    let stopped: CommandResult['stopped']
    const stop = (reason: NonNullable<CommandResult['stopped']>) => {
      if (stopped) return
      stopped = reason
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL') }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') child.kill('SIGKILL') }
      }
    }
    const abort = () => stop('cancelled')
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    const timer = setTimeout(() => stop('timeout'), timeout)
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort) }
    const capture = (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes <= 32768) chunks.push(chunk)
      else stop('limit')
    }
    child.stdout?.on('data', capture)
    child.stderr?.on('data', capture)
    child.on('error', () => { cleanup(); reject(new Fault('SANDBOX', 'Sandbox launcher unavailable')) })
    child.on('close', code => { cleanup(); resolve({ code, output: Buffer.concat(chunks).toString(), stopped }) })
  })
}

export function sandboxFlags() {
  return ['--unshare-all', '--die-with-parent', '--clearenv', '--setenv', 'PATH', '/usr/bin:/bin',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib',
    '--symlink', 'usr/lib64', '/lib64', '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
    '--dir', '/home', '--setenv', 'HOME', '/home']
}

const probeResult = 'nexcode-sandbox-probe-ok'
export async function probeSandbox(signal: AbortSignal, execute: Launch = launch) {
  return execute('/usr/bin/bwrap', [...sandboxFlags(), '--', '/usr/bin/printf', '%s', probeResult], signal, 4000)
}

export type CommandRequest = { workspace: string; argv: readonly string[]; timeout: number; network: boolean }
export function commandApproval(request: CommandRequest) {
  return createHash('sha256').update(JSON.stringify([
    request.workspace, request.argv, request.timeout, request.network
  ])).digest('hex')
}

function directoryIdentity(info: { dev: bigint; ino: bigint }) {
  return `${info.dev}:${info.ino}`
}

export class SandboxBroker {
  #approvals = new Map<string, string | undefined>()
  readonly history: { approval: string; status: string; code?: number | null }[] = []
  constructor(private readonly qualified: () => boolean = () => false, private readonly execute: Launch = launch) {}

  approve(request: CommandRequest) {
    const id = commandApproval(request)
    let identity: string | undefined
    try {
      const info = lstatSync(request.workspace, { bigint: true })
      if (info.isDirectory()) identity = directoryIdentity(info)
    } catch { /* Final authorization also checks the opened object. */ }
    this.#approvals.set(id, identity)
    return id
  }

  async run(request: CommandRequest, approval: string, signal: AbortSignal) {
    const snapshot = { ...request, argv: [...request.argv] }
    if (!this.qualified()) throw new Fault('SANDBOX_BLOCKED', 'Host sandbox acceptance is required')
    const identity = this.#approvals.get(approval)
    if (approval !== commandApproval(snapshot) || !this.#approvals.delete(approval)) {
      throw new Fault('PERMISSION', 'Exact one-time command approval required')
    }
    if (snapshot.network !== false || !snapshot.workspace.startsWith('/') || snapshot.workspace === '/' ||
        !Number.isSafeInteger(snapshot.timeout) || snapshot.timeout < 100 || snapshot.timeout > 30000 ||
        snapshot.argv.length < 1 || snapshot.argv.length > 32) {
      throw new Fault('PERMISSION', 'Command outside sandbox policy')
    }
    snapshot.argv.forEach(arg => string(arg, 512))
    if (!/^\/usr\/bin\/[a-zA-Z0-9_.+-]+$/.test(snapshot.argv[0])) {
      throw new Fault('PERMISSION', 'Command must use an explicit sandbox executable')
    }
    try {
      const probe = await probeSandbox(signal, this.execute)
      if (probe.code !== 0 || probe.output !== probeResult || probe.stopped) {
        throw new Fault('SANDBOX_BLOCKED', 'Namespace self-check failed')
      }
      // prlimit wraps the sandbox and its descendants. No host-mode command fallback.
      let fd: number
      try { fd = openSync(snapshot.workspace, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW) }
      catch { throw new Fault('SANDBOX_BLOCKED', 'Approved workspace is no longer available') }
      try {
        const info = fstatSync(fd, { bigint: true })
        if (!identity || directoryIdentity(info) !== identity) {
          throw new Fault('SANDBOX_BLOCKED', 'Approved workspace identity changed')
        }
        const result = await this.execute('/usr/bin/prlimit', ['--cpu=10:10',
        '--as=1073741824:1073741824', '--nofile=128:128', '--', '/usr/bin/bwrap', ...sandboxFlags(),
          '--ro-bind-fd', '3', '/work', '--chdir', '/work', '--', ...snapshot.argv], signal, snapshot.timeout, fd)
        this.history.push({ approval, status: result.stopped ?? 'exited', code: result.code })
        return result
      } finally { closeSync(fd) }
    } catch (error) {
      this.history.push({ approval, status: 'blocked' })
      throw error
    }
  }
}
