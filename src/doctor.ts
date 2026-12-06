import { spawnSync } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { probeSandbox } from './sandbox.js'
import { providers } from './qualification.js'
import type { Workspace } from './workspace.js'

type Status = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT TESTED'
type Check = { check: string; status: Status; detail: string }
const command = (path: string, args: string[], userBus = false) => spawnSync(path, args, { timeout: 2500,
  stdio: 'ignore', env: userBus ? { DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
    XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR, DISPLAY: process.env.DISPLAY } : { PATH: '/usr/bin:/bin:/usr/local/bin' }
}).status === 0

export async function doctor(workspacePath: string, makeWorkspace: (path: string) => Workspace, signal: AbortSignal) {
  const checks: Check[] = []
  const record = (check: string, status: Status, detail: string) => checks.push({ check, status, detail })
  record('OS', process.platform === 'linux' ? 'PASS' : 'FAIL', process.platform)
  record('Node', process.versions.node === '24.22.3' ? 'PASS' : 'FAIL', process.versions.node)
  for (const [name, commandPath] of [['Git', '/usr/bin/git'], ['ripgrep', 'rg'], ['Bubblewrap', '/usr/bin/bwrap']]) {
    record(name, command(commandPath, ['--version']) ? 'PASS' : 'BLOCKED', 'Executable version check')
  }
  let helper = false
  try {
    accessSync(fileURLToPath(new URL('./workspace-reader', import.meta.url)), constants.X_OK)
    helper = true
  } catch { /* Report the missing executable below. */ }
  record('Native helper', helper ? 'PASS' : 'BLOCKED', helper ? 'Bundled executable present' : 'Build the native helper')
  try {
    const workspace = makeWorkspace(workspacePath)
    try {
      await workspace.inventory(signal)
      record('Workspace security', 'PASS', 'Descriptor-scoped inventory probe')
    } finally { workspace.close() }
  } catch { record('Workspace security', 'FAIL', 'Native inventory unavailable') }

  try {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec("CREATE VIRTUAL TABLE probe USING fts5(text); INSERT INTO probe VALUES ('nexcode')")
      const row = db.prepare("SELECT text FROM probe WHERE probe MATCH 'nexcode'").get()
      record('SQLite FTS5', row?.text === 'nexcode' ? 'PASS' : 'FAIL', 'In-memory index and query')
    } finally { db.close() }
  } catch { record('SQLite FTS5', 'FAIL', 'SQLite index probe failed') }

  try {
    const result = await probeSandbox(signal)
    const passed = result.code === 0 && result.output === 'nexcode-sandbox-probe-ok' && !result.stopped
    record('Sandbox initialization', passed ? 'PASS' : 'BLOCKED', passed ? 'Namespace probe ran' :
      result.output.includes('uid map') ? 'UID mapping failed' : 'Namespace probe failed')
  } catch { record('Sandbox initialization', 'BLOCKED', 'Bubblewrap launcher unavailable') }
  record('Process isolation acceptance', 'NOT TESTED', 'Run the Ubuntu acceptance checks separately')
  record('Secret Service', command('/usr/bin/gdbus', ['call', '--session', '--dest', 'org.freedesktop.secrets',
    '--object-path', '/org/freedesktop/secrets', '--method', 'org.freedesktop.DBus.Peer.Ping'], true) ? 'PASS' : 'BLOCKED',
  'Service reachability only')
  record('Provider configuration', 'PASS', `Known routes: ${Object.keys(providers).join(', ')}. Session credentials and explicit Secret Service storage supported.`)
  record('Live provider qualification', 'NOT TESTED', 'Doctor does not send provider requests')
  return { checks }
}
