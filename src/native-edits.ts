import { spawn } from 'node:child_process'
import { constants, closeSync, fstatSync, openSync, realpathSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { allowedPath, command, native } from './workspace.js'
import { Fault, fields, string } from './core.js'
import { applyUnified, diffText } from './changes.js'
import type { Change, Entry } from './changes.js'
import type { Store } from './store.js'

type Snapshot = { inode: string; mode: string; entry: Entry; empty?: boolean }
type Target = { mode: string; entry: Entry }
type Row = { path: string; before?: Snapshot; after?: Target; staged?: Snapshot }
type State = 'previewed' | 'applying' | 'applied' | 'rolling_back' | 'rolled_back'
type Batch = { id: string; revision: number; state: State; digest: string; rows: Row[]; cursor: number }

function conflict(): never { throw new Fault('EDIT_CONFLICT', 'Edit state conflicts with the journal. Workspace entries and recovery copies were retained.') }
const sameTarget = (actual?: Target, expected?: Target) => JSON.stringify(actual && [actual.mode, actual.entry]) ===
  JSON.stringify(expected && [expected.mode, expected.entry])
const same = (actual?: Snapshot, expected?: Snapshot, empty = true) =>
  actual?.inode === expected?.inode && sameTarget(actual, expected) &&
  (!empty || expected?.entry.kind !== 'directory' || actual?.empty === true)

function text(value: unknown, max = 32768) {
  if (typeof value !== 'string' || value.includes('\0') || Buffer.byteLength(value) > max) {
    throw new Fault('INVALID_INPUT', 'Invalid bounded edit text')
  }
  return value
}

export function parseChanges(value: unknown): Change[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 16) throw new Fault('INVALID_INPUT', 'Expected 1–16 edits')
  return value.map(item => {
    const change = fields(item, ['kind', 'path', 'text', 'patch'])
    const path = string(change.path, 512)
    if (!allowedPath(path)) throw new Fault('PERMISSION', 'Edit path is excluded')
    switch (change.kind) {
      case 'create': case 'replace':
        fields(item, ['kind', 'path', 'text'])
        return { kind: change.kind, path, text: text(change.text) }
      case 'patch':
        fields(item, ['kind', 'path', 'patch'])
        return { kind: change.kind, path, patch: text(change.patch, 65536) }
      case 'mkdir': case 'delete':
        fields(item, ['kind', 'path'])
        return { kind: change.kind, path }
      default: throw new Fault('INVALID_INPUT', 'Unknown edit operation')
    }
  })
}

export class NativeEdits {
  readonly #fd: number
  readonly identity: string
  constructor(path: string, private readonly store: Store,
    private readonly checkpoint: (event: 'parked' | 'published' | 'restored', path: string) => void = () => {}) {
    if (process.platform !== 'linux') throw new Fault('WORKSPACE', 'Native edits require Linux')
    const root = realpathSync(resolve(path))
    if (root === '/') throw new Fault('WORKSPACE', 'Select a disposable workspace')
    this.#fd = openSync(root, constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_RDONLY)
    const info = fstatSync(this.#fd, { bigint: true })
    this.identity = JSON.stringify([root, String(info.dev), String(info.ino)])
  }

  close() { closeSync(this.#fd) }
  list() { return this.store.listEdits(this.identity) }

  private call(args: string[], input?: string) {
    return command(native, args, { fd: this.#fd, input, max: 33024, strictText: true })
  }

  private async snapshot(name: string, slot = false): Promise<Snapshot | undefined> {
    const result = await this.call([slot ? 'edit-slot' : 'edit-inspect', name])
    if (result.code === 3) return undefined
    if (result.code !== 0) conflict()
    const end = result.output.indexOf('\n')
    const header = /^(file|directory) (\d+:\d+) ([0-7]{1,3})$/.exec(result.output.slice(0, end))
    if (end < 0 || !header) conflict()
    const body = result.output.slice(end + 1)
    const entry: Entry = header[1] === 'file' ? { kind: 'file', text: body } : { kind: 'directory' }
    return { inode: header[2], mode: header[3], entry, empty: entry.kind === 'directory' ? body === '1' : undefined }
  }

  async preview(input: unknown) {
    const rows: Row[] = []
    const seen = new Set<string>()
    for (const change of parseChanges(input)) {
      if (seen.has(change.path)) conflict()
      seen.add(change.path)
      const before = await this.snapshot(change.path)
      let after: Target | undefined
      switch (change.kind) {
        case 'mkdir':
          if (before) conflict()
          after = { mode: '700', entry: { kind: 'directory' } }
          break
        case 'create':
          if (before) conflict()
          after = { mode: '600', entry: { kind: 'file', text: change.text } }
          break
        case 'replace': case 'patch':
          if (before?.entry.kind !== 'file') conflict()
          after = { mode: before.mode, entry: { kind: 'file', text: !('patch' in change) ?
            change.text : text(applyUnified(change.path, before.entry.text, change.patch)) } }
          break
        case 'delete':
          if (before?.entry.kind !== 'file') conflict()
      }
      rows.push({ path: change.path, before, after })
    }
    const id = randomUUID()
    const digest = createHash('sha256').update(JSON.stringify([id, this.identity, rows])).digest('hex')
    const batch: Batch = { id, revision: 0, state: 'previewed', digest, rows, cursor: 0 }
    this.store.createEdit(this.identity, batch)
    return { id, digest, changes: rows.map(row => ({
      path: row.path,
      diff: diffText({ path: row.path, before: row.before?.entry, after: row.after?.entry },
        row.before?.entry.kind === 'file' ? row.before.entry.text : '',
        row.after?.entry.kind === 'file' ? row.after.entry.text : '')
    })) }
  }

  private async locked<T>(operation: () => Promise<T>) {
    const child = spawn(native, ['edit-lock'], { env: {}, stdio: ['pipe', 'pipe', 'ignore', this.#fd] })
    const closed = new Promise<void>(resolve => child.once('close', () => resolve()))
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL')
          reject(new Fault('EDIT_LOCK', 'Workspace edit lock timed out'))
        }, 3000)
        const fail = () => { clearTimeout(timer); reject(new Fault('EDIT_LOCK', 'Workspace edit lock unavailable')) }
        child.once('error', fail)
        child.once('close', fail)
        child.stdout?.once('data', (chunk: Buffer) => {
          clearTimeout(timer)
          if (chunk.toString() === 'locked\n') resolve()
          else fail()
        })
      })
      return await operation()
    } finally {
      child.stdin?.destroy()
      await closed
    }
  }

  private batch(id: string) {
    return this.store.loadEdit(this.identity, string(id, 36)) as Batch
  }

  async apply(id: string, digest: string, signal = new AbortController().signal) {
    signal.throwIfAborted()
    return this.locked(async () => {
      const batch = this.batch(id)
      if (batch.digest !== digest || (batch.state !== 'previewed' && batch.state !== 'applying')) {
        throw new Fault('PERMISSION', 'Exact preview approval or previously approved recovery required')
      }
      if (batch.state === 'previewed') {
        for (const row of batch.rows) {
          if (!same(await this.snapshot(row.path), row.before)) conflict()
        }
        signal.throwIfAborted()
        batch.state = 'applying'
        this.store.saveEdit(this.identity, batch)
      }
      while (batch.cursor < batch.rows.length) {
        signal.throwIfAborted()
        await this.forward(batch, batch.cursor)
        batch.cursor++
        this.store.saveEdit(this.identity, batch)
      }
      batch.state = 'applied'
      this.store.saveEdit(this.identity, batch)
      return { id, state: batch.state }
    })
  }

  async rollback(id: string, digest: string, signal = new AbortController().signal) {
    signal.throwIfAborted()
    return this.locked(async () => {
      const batch = this.batch(id)
      if (batch.digest !== digest || !['applied', 'applying', 'rolling_back'].includes(batch.state)) {
        throw new Fault('PERMISSION', 'Exact journal approval required for rollback')
      }
      if (batch.state !== 'rolling_back') {
        batch.cursor = batch.state === 'applied' ? batch.rows.length : Math.min(batch.rows.length, batch.cursor + 1)
        batch.state = 'rolling_back'
        this.store.saveEdit(this.identity, batch)
      }
      while (batch.cursor > 0) {
        signal.throwIfAborted()
        await this.reverse(batch, batch.cursor - 1)
        batch.cursor--
        this.store.saveEdit(this.identity, batch)
      }
      batch.state = 'rolled_back'
      this.store.saveEdit(this.identity, batch)
      return { id, state: batch.state }
    })
  }

  private slots(batch: Batch, index: number) {
    return { prior: `${batch.id}-${index}-b`, next: `${batch.id}-${index}-a` }
  }

  private async move(slot: string, path: string, direction: 'park' | 'publish', snapshot: Snapshot) {
    const result = await this.call(['edit-move', slot, path, direction, snapshot.inode])
    if (result.code !== 0) conflict()
    if (!same(await this.snapshot(direction === 'park' ? slot : path, direction === 'park'), snapshot)) conflict()
  }

  private async forward(batch: Batch, index: number) {
    const row = batch.rows[index]
    const slots = this.slots(batch, index)
    const current = await this.snapshot(row.path)
    const prior = await this.snapshot(slots.prior, true)
    if (prior && !same(prior, row.before)) conflict()
    if (row.staged && same(current, row.staged) && (!row.before || prior)) return
    if (!same(current, prior ? undefined : row.before)) conflict()
    if (row.after && !row.staged) {
      let staged = await this.snapshot(slots.next, true)
      if (!staged) {
        const result = await this.call(['edit-stage', slots.next, row.after.entry.kind, row.after.mode],
          row.after.entry.kind === 'file' ? row.after.entry.text : undefined)
        if (result.code !== 0) conflict()
        staged = await this.snapshot(slots.next, true)
      }
      if (!staged || !sameTarget(staged, row.after) || (staged.entry.kind === 'directory' && !staged.empty)) conflict()
      row.staged = staged
      this.store.saveEdit(this.identity, batch)
    }
    if (current) {
      await this.move(slots.prior, row.path, 'park', current)
      this.checkpoint('parked', row.path)
    }
    if (row.staged) {
      if (!same(await this.snapshot(slots.next, true), row.staged)) conflict()
      await this.move(slots.next, row.path, 'publish', row.staged)
      this.checkpoint('published', row.path)
    }
  }

  private async reverse(batch: Batch, index: number) {
    const row = batch.rows[index]
    const slots = this.slots(batch, index)
    const current = await this.snapshot(row.path)
    const prior = await this.snapshot(slots.prior, true)
    if (!prior && same(current, row.before)) return
    if (row.before && !same(prior, row.before)) conflict()
    if (current) {
      if (!row.staged || !same(current, row.staged)) conflict()
      await this.move(slots.next, row.path, 'park', row.staged)
    }
    if (prior) {
      await this.move(slots.prior, row.path, 'publish', prior)
      this.checkpoint('restored', row.path)
    }
  }
}
