import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { constants, openSync, closeSync, realpathSync, statSync, fstatSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { symbolHits } from './context.js'
import { Fault, string } from './core.js'

export const native = fileURLToPath(new URL('./workspace-reader', import.meta.url))
const env = {
  PATH: '/usr/bin:/bin:/usr/local/bin', LC_ALL: 'C', GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
  GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0'
}

export async function command(executable: string, args: string[], options: {
  signal?: AbortSignal; fd?: number; input?: string; cwd?: string; max?: number; strictText?: boolean
} = {}) {
  options.signal?.throwIfAborted()
  return new Promise<{ code: number | null; output: string }>((accept, reject) => {
    const child = spawn(executable, args, {
      env, cwd: options.cwd, signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000),
      stdio: options.fd === undefined ? ['pipe', 'pipe', 'ignore'] : ['pipe', 'pipe', 'ignore', options.fd]
    })
    const chunks: Buffer[] = []
    let bytes = 0
    child.stdout?.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > (options.max ?? 512 * 1024)) child.kill()
      else chunks.push(chunk)
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(options.input)
    child.on('error', error => reject(options.signal?.aborted ? options.signal.reason : new Fault('WORKSPACE', error.name === 'AbortError' ? 'Workspace command timed out' : 'Required workspace tool unavailable')))
    child.on('close', code => {
      if (bytes > (options.max ?? 512 * 1024)) {
        reject(new Fault('LIMIT', 'Workspace output limit reached'))
        return
      }
      try {
        const buffer = Buffer.concat(chunks)
        accept({ code, output: options.strictText ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer) :
          buffer.toString('utf8') })
      } catch { reject(new Fault('WORKSPACE', 'Workspace file is not valid UTF-8')) }
    })
  })
}

export function allowedPath(path: string) {
  const parts = path.split('/')
  return !isAbsolute(path) && !/[\x00-\x1f\x7f\\]/u.test(path) && parts.every(part => {
    const name = part.toLowerCase()
    return name && name !== '.' && name !== '..' &&
      !/^(?:\.env(?:\.|$)|\.git(?:$|\/)|\.npmrc$|\.netrc$|\.ssh$|\.aws$|\.gnupg$|\.config$|\.codex$|\.agents$|\.secrets$|\.nexcode-edits$|secrets?$|credentials?(?:\.|$)|id_(?:rsa|ed25519|ecdsa|dsa)(?:\.|$)|node_modules$|vendor$|dist$|build$)/.test(name) &&
      !/\.(?:pem|key|p12|pfx|kdbx|sqlite(?:3)?|db)$/.test(name)
  })
}

const indexedFile = /^(100[67][0-7]{2}|120000|160000) ([a-f0-9]{40}|[a-f0-9]{64}) ([0-3])\t(.+)$/

export class Workspace {
  readonly root: string
  private readonly fd: number

  constructor(path: string) {
    if (process.platform !== 'linux') throw new Fault('WORKSPACE', 'Workspace reads require Linux')
    try {
      this.root = realpathSync(resolve(path))
      if (this.root === '/') throw new Fault('WORKSPACE', 'Select a specific workspace directory')
      this.fd = openSync(this.root, constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_RDONLY)
    } catch (error) {
      if (error instanceof Fault) throw error
      throw new Fault('WORKSPACE', 'Cannot open selected workspace')
    }
  }

  close() { closeSync(this.fd) }

  async read(path: string, signal?: AbortSignal) {
    string(path, 512)
    if (!allowedPath(path)) throw new Fault('PERMISSION', 'Path is excluded')
    const result = await command(native, ['read', path], { fd: this.fd, signal, max: 32768 })
    if (result.code !== 0) throw new Fault('WORKSPACE', 'File unavailable under workspace read policy')
    return result.output
  }

  async inventory(signal?: AbortSignal) {
    const result = await command(native, ['list'], { fd: this.fd, signal })
    if (result.code !== 0) throw new Fault('WORKSPACE', 'Secure workspace inventory unavailable')
    return result.output.split('\0').filter(path => path.length <= 512 && allowedPath(path)).sort()
  }

  async map(goal: string, signal?: AbortSignal) {
    const files = await this.inventory(signal)
    const words = goal.toLowerCase().match(/[a-z0-9_]{3,}/g) ?? []
    const score = (path: string) => words.filter(word => path.toLowerCase().includes(word)).length
    const relevant = [...files].sort((a, b) => score(b) - score(a) || a.split('/').length - b.split('/').length || a.localeCompare(b)).slice(0, 12)
    const relevantDirs = new Set(relevant.map(path => dirname(path)))
    const instructions = files.filter(path => ['AGENTS.md', 'README.md'].includes(path.split('/').at(-1) ?? '') &&
      (dirname(path) === '.' || relevantDirs.has(dirname(path)))).slice(0, 12)
    const samples = []
    for (const path of relevant.slice(0, 6)) {
      try { samples.push({ path, text: await this.read(path, signal) }) }
      catch (error) { if (signal?.aborted || !(error instanceof Fault)) throw error }
    }
    return { files: files.length, relevant, instructions, symbols: symbolHits(samples, goal) }
  }

  async search(query: string, signal?: AbortSignal) {
    string(query, 120)
    if (/[\r\n]/.test(query)) throw new Fault('INVALID_INPUT', 'Search expects one line')
    const files = await this.inventory(signal)
    const selected = [...files].sort((a, b) => Number(b.toLowerCase().includes(query.toLowerCase())) -
      Number(a.toLowerCase().includes(query.toLowerCase()))).slice(0, 80)
    const matches: { path: string; lines: string[] }[] = []
    let scanned = 0
    for (const path of selected) {
      scanned++
      signal?.throwIfAborted()
      let input: string
      try { input = await this.read(path, signal) }
      catch (error) {
        if (error instanceof Fault && error.code === 'WORKSPACE' &&
            error.message === 'File unavailable under workspace read policy') continue
        throw error
      }
      const result = await command('rg', ['--no-config', '--color=never', '--fixed-strings', '-in', '-m', '3', '-e', query, '-'],
        { input, signal, max: 40000 })
      if (result.code === 0) matches.push({ path, lines: result.output.trimEnd().split('\n').map(line => line.slice(0, 300)) })
      else if (result.code !== 1) throw new Fault('WORKSPACE', 'Ripgrep search failed')
      if (matches.length >= 12) break
    }
    return { matches, scanned, truncated: files.length > scanned }
  }

  private git(args: string[], signal?: AbortSignal, max?: number) {
    const bound = fstatSync(this.fd)
    const current = statSync(this.root)
    if (bound.dev !== current.dev || bound.ino !== current.ino) {
      throw new Fault('WORKSPACE', 'Workspace directory changed. Reopen before inspecting Git.')
    }
    return command('/usr/bin/git', [
      '--no-pager', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false',
      '--git-dir=.git', '--work-tree=.', ...args
    ], { cwd: this.root, signal, max })
  }

  private async hasGit(signal?: AbortSignal) {
    return (await command(native, ['git-root'], { fd: this.fd, signal })).code === 0
  }

  async stagedDiff(path: string, signal?: AbortSignal) {
    if (!allowedPath(path)) throw new Fault('PERMISSION', 'Path is excluded')
    const info = await this.gitInfo(signal)
    if (!info.repository) throw new Fault('WORKSPACE', 'Select the Git repository root')
    if (!info.staged.some(item => item.path === path)) return ''
    const result = await this.git([
      'diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-renames',
      '--ignore-submodules=all', '--', path
    ], signal, 32768)
    if (result.code !== 0) throw new Fault('WORKSPACE', 'Staged diff unavailable')
    return result.output
  }

  async worktreeDiff(path: string, signal?: AbortSignal) {
    if (!allowedPath(path)) throw new Fault('PERMISSION', 'Path is excluded')
    if (!await this.hasGit(signal)) throw new Fault('WORKSPACE', 'Select the Git repository root')
    const index = await this.git(['ls-files', '--stage', '-z', '--', path], signal)
    const row = indexedFile.exec(index.output.slice(0, -1))
    if (index.code !== 0 || !row || !row[1].startsWith('100') || row[3] !== '0' || row[4] !== path) {
      throw new Fault('WORKSPACE', 'Worktree diff requires a tracked regular file')
    }
    const previous = await this.git(['cat-file', 'blob', row[2]], signal, 32768)
    if (previous.code !== 0 || previous.output.includes('\0')) throw new Fault('WORKSPACE', 'Index text unavailable')
    const current = await this.read(path, signal)
    const scratch = await mkdtemp(join(tmpdir(), 'nexcode-diff-'))
    try {
      await writeFile(join(scratch, 'index'), previous.output, { mode: 0o600 })
      await writeFile(join(scratch, 'workspace'), current, { mode: 0o600 })
      const diff = await command('/usr/bin/git', ['--no-pager', 'diff', '--no-index',
        '--no-ext-diff', '--no-textconv', '--', 'index', 'workspace'], { cwd: scratch, signal, max: 32768 })
      if (diff.code !== 0 && diff.code !== 1) throw new Fault('WORKSPACE', 'Worktree diff unavailable')
      return diff.output
    } finally { await rm(scratch, { recursive: true, force: true }) }
  }

  async stagedPaths(signal: AbortSignal) {
    if (!await this.hasGit(signal)) return []
    const result = await this.git(['diff', '--cached', '--name-only', '-z', '--no-ext-diff', '--no-textconv',
      '--ignore-submodules=all', '--'], signal)
    return result.code === 0 ? result.output.split('\0').filter(allowedPath) : []
  }

  async gitHistory(signal: AbortSignal) {
    if (!await this.hasGit(signal)) return { repository: false, branch: null, commits: [] }
    const branch = await this.git(['symbolic-ref', '--quiet', '--short', 'HEAD'], signal, 4096)
    const head = await this.git(['rev-parse', '--verify', 'HEAD'], signal, 4096)
    if (head.code !== 0) return { repository: true, branch: branch.code === 0 ? branch.output.trim() : null, commits: [] }
    const history = await this.git(['log', '-16', '--no-show-signature', '--no-notes',
      '--format=%H%x00%ct%x00%s', '-z', 'HEAD', '--'], signal, 16384)
    if (history.code !== 0) throw new Fault('WORKSPACE', 'Git history unavailable')
    const fields = history.output.split('\0')
    const commits = []
    for (let i = 0; i + 2 < fields.length; i += 3) {
      if (!/^[a-f0-9]{40,64}$/.test(fields[i])) continue
      commits.push({ id: fields[i], time: Number(fields[i + 1]) * 1000, subject: fields[i + 2].slice(0, 240) })
    }
    return { repository: true, branch: branch.code === 0 ? branch.output.trim() : null, commits }
  }

  async gitInfo(signal?: AbortSignal) {
    // Plumbing only. Git must not run worktree filters to compute status.
    if (!await this.hasGit(signal)) return { repository: false as const }
    const git = (args: string[]) => this.git(args, signal)
    const head = await git(['rev-parse', '--verify', 'HEAD'])
    const revision = head.code === 0 && /^[a-f0-9]{40,64}$/.test(head.output.trim()) ? head.output.trim() : null
    const staged = await git(['diff', '--cached', '--name-status', '-z', '--no-ext-diff', '--no-textconv', '--no-renames', '--ignore-submodules=all', '--'])
    if (staged.code !== 0) throw new Fault('WORKSPACE', 'Git index inspection failed')
    const entries = staged.output.split('\0')
    const changes = []
    for (let i = 0; i + 1 < entries.length - 1; i += 2) {
      if (allowedPath(entries[i + 1])) changes.push({ status: entries[i], path: entries[i + 1] })
    }
    const index = await git(['ls-files', '--stage', '-z'])
    if (index.code !== 0) throw new Fault('WORKSPACE', 'Git index listing failed')
    const inventory = await this.inventory(signal)
    const visible = new Set(inventory)
    const tracked = new Set<string>()
    const worktree: { path: string; status: string }[] = []
    let inspected = 0
    let incomplete = false
    for (const row of index.output.split('\0')) {
      const item = indexedFile.exec(row)
      if (!item || !allowedPath(item[4])) continue
      const [, mode, hash, stage, path] = item
      tracked.add(path)
      if (stage !== '0') {
        if (!worktree.some(change => change.path === path)) worktree.push({ path, status: 'unmerged' })
        continue
      }
      if (!mode.startsWith('100')) continue
      if (!visible.has(path) || inspected >= 80) { incomplete = true; continue }
      inspected++
      try {
        const text = await this.read(path, signal)
        const body = Buffer.from(text)
        const actual = createHash(hash.length === 40 ? 'sha1' : 'sha256')
          .update('blob ' + body.length + '\0').update(body).digest('hex')
        if (actual !== hash) worktree.push({ path, status: 'content_changed' })
      } catch (error) {
        if (signal?.aborted || !(error instanceof Fault)) throw error
        incomplete = true
      }
    }
    // Git's exclude rules are used without invoking filters against worktree content.
    const untracked = await git(['ls-files', '--others', '--exclude-standard', '-z'])
    if (untracked.code !== 0) throw new Fault('WORKSPACE', 'Git untracked listing failed')
    const candidates = untracked.output.split('\0').filter(path => visible.has(path) && !tracked.has(path))
    return { repository: true as const, revision, staged: changes.slice(0, 100),
      stagedTruncated: changes.length > 100, worktree: worktree.slice(0, 100),
      untracked: candidates.slice(0, 100), worktreePartial: incomplete || worktree.length > 100 || candidates.length > 100 }

  }
}
