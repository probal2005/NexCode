import { createHash, randomUUID } from 'node:crypto'
import { Fault, string } from './core.js'
import { allowedPath } from './workspace.js'

export type Entry = { kind: 'file'; text: string } | { kind: 'directory' }
export type Change =
  | { kind: 'create' | 'replace'; path: string; text: string }
  | { kind: 'patch'; path: string; patch: string }
  | { kind: 'mkdir' | 'delete'; path: string }

function conflict(): never { throw new Fault('CONFLICT', 'Edit precondition failed') }
const hash = (entry?: Entry) => createHash('sha256').update(JSON.stringify(entry ?? null)).digest('hex')

function textLines(text: string) {
  if (text && !text.endsWith('\n')) throw new Fault('PATCH', 'Unified patch requires LF-terminated text')
  return text ? text.slice(0, -1).split('\n') : []
}

export function applyUnified(path: string, original: string, patch: string) {
  if (Buffer.byteLength(patch) > 65536 || patch.includes('\r') || original.includes('\r')) {
    throw new Fault('PATCH', 'Patch or source exceeds text policy')
  }
  const lines = textLines(patch)
  if (lines.shift() !== '--- a/' + path || lines.shift() !== '+++ b/' + path) {
    throw new Fault('PATCH', 'Patch headers must match the approved file')
  }
  const source = textLines(original)
  const output: string[] = []
  let offset = 0
  let index = 0
  if (!lines.length) throw new Fault('PATCH', 'Patch requires at least one hunk')
  while (index < lines.length) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(lines[index++])
    if (!header) throw new Fault('PATCH', 'Malformed hunk header')
    const oldCount = Number(header[2] ?? 1)
    const newCount = Number(header[4] ?? 1)
    const start = Number(header[1]) - (oldCount ? 1 : 0)
    const nextStart = Number(header[3]) - (newCount ? 1 : 0)
    if (![start, nextStart, oldCount, newCount].every(Number.isSafeInteger) ||
        start < offset || start > source.length) conflict()
    output.push(...source.slice(offset, start))
    if (output.length !== nextStart) conflict()
    offset = start
    let removed = 0
    let added = 0
    while (removed < oldCount || added < newCount) {
      const line = lines[index++]
      if (!line || ![' ', '-', '+'].includes(line[0])) throw new Fault('PATCH', 'Malformed hunk line')
      const value = line.slice(1)
      if (line[0] !== '+') {
        if (++removed > oldCount || source[offset++] !== value) conflict()
      }
      if (line[0] !== '-') {
        if (++added > newCount) conflict()
        output.push(value)
      }
    }
  }
  output.push(...source.slice(offset))
  return output.length ? output.join('\n') + '\n' : ''
}

type Record = { path: string; before?: Entry; after?: Entry }
export type Preview = { id: string; digest: string; changes: {
  path: string; beforeSha256: string; afterSha256: string; diff: string
}[] }

export function diffText(row: Record, from: string, to: string) {
  const format = (value: string, prefix: string) => {
    if (!value) return []
    const lines = value.split('\n')
    const terminated = value.endsWith('\n')
    if (terminated) lines.pop()
    const result = lines.map(line => prefix + line)
    if (!terminated) result.push('\\ No newline at end of file')
    return result
  }
  if (from === to) return row.before?.kind === row.after?.kind ? '' :
    (row.after?.kind === 'directory' ? 'Create directory' : row.after ? 'Create empty file' : 'Delete empty file')
  const a = format(from, '-')
  const b = format(to, '+')
  const start = (lines: string[]) => lines.filter(line => !line.startsWith('\\')).length
  return [
    row.before ? '--- a/' + row.path : '--- /dev/null',
    row.after ? '+++ b/' + row.path : '+++ /dev/null',
    `@@ -${start(a) ? 1 : 0},${start(a)} +${start(b) ? 1 : 0},${start(b)} @@`,
    ...a, ...b, ''
  ].join('\n')
}

// An isolated transactional overlay. There is deliberately no filesystem commit backend.
export class EditOverlay {
  #tree = new Map<string, Entry>()
  #journal = new Map<string, { digest: string; rows: Record[]; state: 'previewed' | 'approved' | 'applied' | 'rolled_back' }>()

  constructor(files: ReadonlyMap<string, string> = new Map()) {
    for (const [path, text] of files) {
      this.path(path)
      for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) {
        const parent = path.slice(0, i)
        if (this.#tree.get(parent)?.kind === 'file') conflict()
        this.#tree.set(parent, { kind: 'directory' })
      }
      if (this.#tree.has(path)) conflict()
      this.#tree.set(path, { kind: 'file', text: this.text(text) })
    }
  }
  private path(path: string) {
    if (!allowedPath(string(path, 512))) throw new Fault('PERMISSION', 'Path is excluded')
  }
  private text(text: string) {
    if (typeof text !== 'string' || text.includes('\0') || Buffer.byteLength(text) > 32768) {
      throw new Fault('LIMIT', 'Overlay file exceeds text limit')
    }
    return text
  }
  read(path: string) {
    this.path(path)
    const entry = this.#tree.get(path)
    return entry?.kind === 'file' ? entry.text : undefined
  }
  status(id: string) { return this.#journal.get(id)?.state }

  preview(changes: readonly Change[]): Preview {
    if (!changes.length || changes.length > 16) throw new Fault('LIMIT', 'Change batch exceeds limit')
    const rows: Record[] = []
    const seen = new Set<string>()
    const next = new Map(this.#tree)
    for (const change of changes) {
      const { path } = change
      this.path(path)
      if (seen.has(path)) conflict()
      seen.add(path)
      const parent = path.slice(0, Math.max(path.lastIndexOf('/'), 0))
      if (parent && next.get(parent)?.kind !== 'directory') conflict()
      const before = next.get(path)
      let after: Entry | undefined
      switch (change.kind) {
        case 'mkdir':
          if (before) conflict()
          after = { kind: 'directory' }
          break
        case 'create':
          if (before) conflict()
          after = { kind: 'file', text: this.text(change.text) }
          break
        case 'replace':
        case 'patch':
          if (before?.kind !== 'file') conflict()
          after = { kind: 'file', text: this.text(change.kind === 'patch' ?
            applyUnified(path, before.text, change.patch) : change.text) }
          break
        case 'delete':
          if (before?.kind !== 'file') conflict()
          break
        default: throw new Fault('INVALID_INPUT', 'Unknown edit operation')
      }
      rows.push({ path, before, after })
      if (after) next.set(path, after)
      else next.delete(path)
    }
    const id = randomUUID()
    const digest = createHash('sha256').update(JSON.stringify([id, rows])).digest('hex')
    this.#journal.set(id, { digest, rows, state: 'previewed' })
    return { id, digest, changes: rows.map(row => ({
      path: row.path, beforeSha256: hash(row.before), afterSha256: hash(row.after),
      diff: diffText(row, row.before?.kind === 'file' ? row.before.text : '', row.after?.kind === 'file' ? row.after.text : '')
    })) }
  }

  approve(id: string, digest: string) {
    const entry = this.#journal.get(id)
    if (entry?.state !== 'previewed' || entry.digest !== digest) {
      throw new Fault('PERMISSION', 'Exact edit preview approval required')
    }
    entry.state = 'approved'
  }
  apply(id: string) { this.update(id, 'approved') }
  rollback(id: string) { this.update(id, 'applied') }
  private update(id: string, from: 'approved' | 'applied') {
    const entry = this.#journal.get(id)
    if (entry?.state !== from) throw new Fault('PERMISSION', 'Edit transaction state unavailable')
    const next = new Map(this.#tree)
    const forward = from === 'approved'
    for (const row of forward ? entry.rows : entry.rows.toReversed()) {
      const expected = forward ? row.before : row.after
      const value = forward ? row.after : row.before
      if (hash(next.get(row.path)) !== hash(expected)) conflict()
      if (value) next.set(row.path, value)
      else {
        if (expected?.kind === 'directory' && [...next.keys()].some(path => path.startsWith(row.path + '/'))) conflict()
        next.delete(row.path)
      }
    }
    for (const path of next.keys()) {
      if (path.includes('/') && next.get(path.slice(0, path.lastIndexOf('/')))?.kind !== 'directory') conflict()
    }
    this.#tree = next
    entry.state = forward ? 'applied' : 'rolled_back'
  }
}
