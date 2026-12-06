import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { Fault } from './core.js'
import type { ProviderId } from './qualification.js'

export type SecretTool = (args: string[], input: string | undefined, signal: AbortSignal) => Promise<string>

const secretTool: SecretTool = (args, input, signal) => {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/secret-tool', args, {
      env: { PATH: '/usr/bin:/bin', DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
        XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR, LANG: 'C' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      stdio: ['pipe', 'pipe', 'ignore']
    })
    let output = ''
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (output.length + chunk.length <= 1024) output += chunk
      else child.kill()
    })
    child.on('error', () => reject(signal.aborted ? signal.reason : new Fault('KEYRING', 'Secret Service unavailable')))
    child.on('close', code => code === 0 ? resolve(output) :
      reject(new Fault('KEYRING', 'Secret Service unavailable or credential missing')))
  })
}

export class Keyring {
  private readonly scope: string
  constructor(workspace: string, private readonly execute: SecretTool = secretTool) {
    this.scope = createHash('sha256').update(workspace).digest('hex')
  }
  private attributes(provider: ProviderId) {
    return ['application', 'nexcode-ai', 'workspace', this.scope, 'provider', provider]
  }
  async save(provider: ProviderId, credential: string, signal: AbortSignal) {
    await this.execute(['store', '--label=NexCode provider credential', ...this.attributes(provider)], credential, signal)
  }
  async load(provider: ProviderId, signal: AbortSignal) {
    return (await this.execute(['lookup', ...this.attributes(provider)], undefined, signal)).replace(/\r?\n$/, '')
  }
  async remove(provider: ProviderId, signal: AbortSignal) {
    await this.execute(['clear', ...this.attributes(provider)], undefined, signal)
  }
}
