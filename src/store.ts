import { constants, closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { Fault } from './core.js'
import type { QuotaCharge } from './quota.js'
import type { State } from './core.js'
import type { IndexedFile, TaskMode } from './intelligence.js'
import type { Call, Turn } from './providers.js'

export type Session = {
  id: string; workspace: string; state: State; goal: string; turns: Turn[];
  requestAttempts?: number; contextSummary?: { originalBytes: number; sentBytes: number; retainedGroups: number; omitted: number; duplicates: number; truncated: number };
  mode?: TaskMode;
  inference?: 'mock' | 'qualified'; pending?: Call; answer?: string; sequence: number; revision: number; steps: number
}

export class Store {
  private db: DatabaseSync

  constructor(directory: string, workspace: string) {
    const target = resolve(directory)
    function ensureOutside(path: string) {
      const inside = relative(workspace, path)
      if (!inside || (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('../'))) {
        throw new Fault('PERMISSION', 'Session data directory must be outside the workspace')
      }
    }
    ensureOutside(target)
    // Resolve the nearest existing ancestor before creating anything.
    let ancestor = target
    for (;;) {
      try { lstatSync(ancestor); break }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        ancestor = dirname(ancestor)
      }
    }
    ensureOutside(resolve(realpathSync(ancestor), relative(ancestor, target)))
    mkdirSync(target, { recursive: true, mode: 0o700 })
    const resolved = realpathSync(target)
    ensureOutside(resolved)
    const info = lstatSync(resolved)
    if (!info.isDirectory() || (info.mode & 0o077) || info.uid !== process.getuid?.()) {
      throw new Fault('PERMISSION', 'Session data directory must be private and user-owned')
    }
    const file = join(resolved, 'sessions.sqlite')
    const fd = openSync(file, constants.O_CREAT | constants.O_NOFOLLOW | constants.O_RDWR, 0o600)
    closeSync(fd)
    const database = lstatSync(file)
    if (!database.isFile() || database.nlink !== 1 || database.uid !== info.uid || database.mode & 0o077) {
      throw new Fault('PERMISSION', 'Session database must be private and user-owned')
    }
    this.db = new DatabaseSync(file)
    try {
      this.db.exec('PRAGMA busy_timeout=2500; BEGIN IMMEDIATE')
      const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version)
      if (version === 0) this.db.exec(`
        CREATE TABLE session (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL);
        CREATE TABLE journal (session TEXT NOT NULL, call TEXT NOT NULL, state TEXT NOT NULL, result TEXT,
          PRIMARY KEY(session, call));
        CREATE VIRTUAL TABLE memory USING fts5(workspace UNINDEXED, id UNINDEXED, text);
        PRAGMA user_version=1;`)
      if (version <= 1) this.db.exec(`
        CREATE TABLE quota (bucket TEXT PRIMARY KEY, opened INTEGER NOT NULL, reset INTEGER NOT NULL,
          used INTEGER NOT NULL, limit_value INTEGER NOT NULL, cooldown INTEGER NOT NULL);
        PRAGMA user_version=2;`)
      if (version <= 2) this.db.exec(`
        CREATE TABLE usage (bucket TEXT PRIMARY KEY, tokens INTEGER NOT NULL);
        PRAGMA user_version=3;`)
      if (version <= 3) this.db.exec(`
        CREATE TABLE edit_batch (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL);
        CREATE TABLE trusted_issuer (id TEXT PRIMARY KEY, pem TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
        PRAGMA user_version=4;`)
      if (version <= 4) this.db.exec(`
        CREATE TABLE discovery (id INTEGER PRIMARY KEY, source TEXT NOT NULL, timestamp INTEGER NOT NULL, sha256 TEXT NOT NULL, body TEXT NOT NULL);
        CREATE INDEX discovery_source ON discovery(source, id DESC);
        CREATE TABLE provider_registry (version INTEGER PRIMARY KEY, issuer TEXT NOT NULL, installed INTEGER NOT NULL, body TEXT NOT NULL);
        CREATE TABLE provider_revocation (provider TEXT PRIMARY KEY, version INTEGER NOT NULL);
        PRAGMA user_version=5;`)
      if (version <= 5) this.db.exec(`
        CREATE TABLE route_audit (id INTEGER PRIMARY KEY, workspace TEXT NOT NULL, session TEXT NOT NULL, observed INTEGER NOT NULL, body TEXT NOT NULL);
        PRAGMA user_version=6;`)
      if (version <= 6) this.db.exec(`
        CREATE TABLE quota_window (bucket TEXT PRIMARY KEY, unit TEXT NOT NULL,
          reset INTEGER NOT NULL, used INTEGER NOT NULL, ceiling INTEGER NOT NULL);
        CREATE TABLE quota_reservation (id TEXT PRIMARY KEY, account TEXT NOT NULL,
          observed INTEGER NOT NULL, charges TEXT NOT NULL, reported_tokens INTEGER);
        PRAGMA user_version=7;`)
      if (version <= 7) this.db.exec(`
        CREATE TABLE benchmark_run (id INTEGER PRIMARY KEY, observed INTEGER NOT NULL, body TEXT NOT NULL);
        PRAGMA user_version=8;`)
      if (version <= 8) this.db.exec(`
        CREATE TABLE repository_file (workspace TEXT NOT NULL, path TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(workspace,path));
        CREATE VIRTUAL TABLE repository_search USING fts5(workspace UNINDEXED, path, symbols);
        PRAGMA user_version=9;`)
      else if (version !== 9) throw new Fault('DATABASE', 'Unsupported session database version')
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.close()
      if (error instanceof Fault) throw error
      const code = (error as { errcode?: number }).errcode
      if (code === 5 || code === 6) throw new Fault('DATABASE_BUSY', 'State is busy. Close other NexCode instances and retry.')
      throw new Fault('DATABASE_MIGRATION', 'State initialization or migration failed. Preserve the database and test a verified backup in a separate state directory.')
    }
  }

  reserveBudget(account: string, now: number, windowMs: number, limit: number, charges: QuotaCharge[]) {
    const id = randomUUID()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.reserveQuota(account, now, windowMs, limit)
      const read = this.db.prepare('SELECT unit,reset,used,ceiling FROM quota_window WHERE bucket=?')
      const write = this.db.prepare(`INSERT INTO quota_window VALUES (?,?,?,?,?)
        ON CONFLICT(bucket) DO UPDATE SET unit=excluded.unit,reset=excluded.reset,used=excluded.used,ceiling=excluded.ceiling`)
      const applied = charges.map(charge => {
        const previous = read.get(charge.bucket)
        const inWindow = previous && Number(previous.reset) > now
        if (inWindow && previous.unit !== charge.unit) throw new Fault('QUOTA', 'Quota unit changed during active window')
        const ceiling = inWindow ? Math.min(Number(previous.ceiling), charge.limit) : charge.limit
        const used = inWindow ? Number(previous.used) : 0
        const reset = inWindow ? Math.max(Number(previous.reset), charge.reset) : charge.reset
        if (used + charge.amount > ceiling) throw new Fault('QUOTA', 'One or more shared quota windows are exhausted')
        write.run(charge.bucket, charge.unit, reset, used + charge.amount, ceiling)
        return { ...charge, reset }
      })
      this.db.prepare('INSERT INTO quota_reservation VALUES (?,?,?,?,NULL)').run(id, account, now, JSON.stringify(applied))
      this.db.exec('COMMIT')
      return id
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  reconcileBudget(id: string, tokens: number) {
    if (!Number.isSafeInteger(tokens) || tokens < 0 || tokens > 10000000) return
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const row = this.db.prepare('SELECT account,charges FROM quota_reservation WHERE id=? AND reported_tokens IS NULL').get(id)
      if (row) {
        const change = this.db.prepare("UPDATE quota_window SET used=max(0, used + ?) WHERE bucket=? AND reset=? AND unit='tokens'")
        for (const charge of JSON.parse(String(row.charges)) as QuotaCharge[]) {
          if (charge.unit === 'tokens') change.run(tokens - charge.amount, charge.bucket, charge.reset)
        }
        this.db.prepare('UPDATE quota_reservation SET reported_tokens=? WHERE id=?').run(tokens, id)
        this.recordUsage(String(row.account), tokens)
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  quotaDetails() {
    return {
      windows: this.db.prepare("SELECT json_extract(bucket,'$[0]') AS provider, unit,reset,used,ceiling,max(0,ceiling-used) AS remaining FROM quota_window LIMIT 100").all(),
      history: this.db.prepare("SELECT json_extract(account,'$[0]') AS provider, observed,reported_tokens AS reportedTokens,charges FROM quota_reservation ORDER BY rowid DESC LIMIT 50")
        .all().map(({ charges, ...row }) => ({ ...row, estimated: (JSON.parse(String(charges)) as QuotaCharge[])
          .map(({ unit, amount, reset }) => ({ unit, amount, reset })) }))
    }
  }

  reserveQuota(bucket: string, now: number, windowMs: number, limit: number) {
    const result = this.db.prepare(`
      INSERT INTO quota VALUES (?, ?, ?, 1, ?, 0)
      ON CONFLICT(bucket) DO UPDATE SET
        opened = CASE WHEN quota.reset <= ? THEN excluded.opened ELSE quota.opened END,
        reset = CASE WHEN quota.reset <= ? THEN excluded.reset ELSE max(quota.reset, quota.opened + ?) END,
        used = CASE WHEN quota.reset <= ? THEN 1 ELSE quota.used + 1 END,
        limit_value = CASE WHEN quota.reset <= ? THEN excluded.limit_value ELSE min(quota.limit_value, excluded.limit_value) END
      WHERE quota.cooldown <= ? AND quota.opened <= ? AND
        (quota.reset <= ? OR quota.used < min(quota.limit_value, excluded.limit_value))
    `).run(bucket, now, now + windowMs, limit, now, now, windowMs, now, now, now, now, now)
    if (!result.changes) throw new Fault('QUOTA', 'Request quota or cooldown blocks this account')
  }

  throttleQuota(bucket: string, until: number) {
    this.db.prepare('UPDATE quota SET cooldown=max(cooldown, ?) WHERE bucket=?').run(until, bucket)
  }

  recordUsage(bucket: string, tokens: number) {
    this.db.prepare('INSERT INTO usage VALUES (?, ?) ON CONFLICT(bucket) DO UPDATE SET tokens=tokens+excluded.tokens')
      .run(bucket, tokens)
  }

  accountQuota(bucket: string) {
    return this.db.prepare(`SELECT opened, reset, used, limit_value AS requestLimit, cooldown,
      coalesce(tokens, 0) AS reportedLifetimeTokens FROM quota LEFT JOIN usage USING(bucket) WHERE bucket=?`).get(bucket)
  }

  quotas() {
    return this.db.prepare(`SELECT CASE WHEN json_valid(bucket) THEN json_extract(bucket, '$[0]') END AS provider,
      opened, reset, used, limit_value AS requestLimit, cooldown,
      coalesce(tokens, 0) AS reportedLifetimeTokens FROM quota LEFT JOIN usage USING(bucket) ORDER BY bucket`).all()
  }

  createEdit(workspace: string, batch: { id: string; revision: number }) {
    this.db.prepare('INSERT INTO edit_batch VALUES (?, ?, ?, ?)').run(batch.id, workspace, batch.revision, JSON.stringify(batch))
  }

  loadEdit(workspace: string, id: string) {
    const row = this.db.prepare('SELECT body FROM edit_batch WHERE workspace=? AND id=?').get(workspace, id)
    if (!row) throw new Fault('NOT_FOUND', 'Edit batch unavailable for this workspace')
    return JSON.parse(String(row.body)) as unknown
  }

  saveEdit(workspace: string, batch: { id: string; revision: number }) {
    const next = { ...batch, revision: batch.revision + 1 }
    const result = this.db.prepare('UPDATE edit_batch SET revision=?,body=? WHERE workspace=? AND id=? AND revision=?')
      .run(next.revision, JSON.stringify(next), workspace, batch.id, batch.revision)
    if (!result.changes) throw new Fault('CONFLICT', 'Edit journal changed elsewhere')
    batch.revision = next.revision
  }

  listEdits(workspace: string) {
    return this.db.prepare("SELECT id, json_extract(body, '$.state') AS state FROM edit_batch WHERE workspace=? ORDER BY rowid DESC LIMIT 50")
      .all(workspace)
  }

  trustIssuer(id: string, pem: string) {
    this.db.prepare('INSERT INTO trusted_issuer VALUES (?, ?, 0) ON CONFLICT DO NOTHING').run(id, pem)
  }

  revokeIssuer(id: string) {
    return this.db.prepare('UPDATE trusted_issuer SET revoked=1 WHERE id=?').run(id).changes === 1
  }

  issuer(id: string) {
    const row = this.db.prepare('SELECT pem FROM trusted_issuer WHERE id=? AND revoked=0').get(id)
    return row ? String(row.pem) : undefined
  }

  issuers() {
    return this.db.prepare('SELECT id, revoked FROM trusted_issuer ORDER BY rowid DESC LIMIT 50').all()
  }

  latestDiscovery(source: string) {
    return this.db.prepare('SELECT timestamp, sha256, body FROM discovery WHERE source=? ORDER BY id DESC LIMIT 1').get(source)
  }

  appendDiscovery(source: string, now: number, sha256: string, body: string) {
    this.db.prepare('INSERT INTO discovery(source,timestamp,sha256,body) VALUES (?,?,?,?)').run(source, now, sha256, body)
  }

  discoveryHistory() {
    return this.db.prepare('SELECT id,source,timestamp,sha256,body FROM discovery ORDER BY id DESC LIMIT 30').all()
  }

  currentRegistry() {
    return this.db.prepare('SELECT version,issuer,installed,body FROM provider_registry ORDER BY version DESC LIMIT 1').get()
  }

  registryHistory() {
    return this.db.prepare('SELECT version,issuer,installed FROM provider_registry ORDER BY version DESC LIMIT 50').all()
  }

  registryRevoked(provider: string) {
    return Boolean(this.db.prepare('SELECT 1 FROM provider_revocation WHERE provider=?').get(provider))
  }

  installRegistry(version: number, issuer: string, now: number, body: string, revocations: string[]) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const current = this.currentRegistry()
      if (!this.issuer(issuer) || (current && version <= Number(current.version))) {
        throw new Fault('REGISTRY', 'Registry rollback, replay, or revoked issuer')
      }
      this.db.prepare('INSERT INTO provider_registry VALUES (?,?,?,?)').run(version, issuer, now, body)
      const revoke = this.db.prepare('INSERT INTO provider_revocation VALUES (?,?) ON CONFLICT DO NOTHING')
      for (const id of revocations) revoke.run(id, version)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  recordRoute(workspace: string, session: string, entry: { provider: string; model: string; outcome: string; reasons?: string[]; latencyMs?: number }) {
    this.db.prepare('INSERT INTO route_audit(workspace,session,observed,body) VALUES (?,?,?,?)')
      .run(workspace, session, Date.now(), JSON.stringify(entry))
  }

  routeMeasurements(workspace: string, provider: string, model: string) {
    const row = this.db.prepare(`SELECT count(*) AS attempts,
      sum(CASE WHEN json_extract(body,'$.outcome')='completed' THEN 1 ELSE 0 END) AS completions,
      avg(json_extract(body,'$.latencyMs')) AS latencyMs
      FROM (SELECT body FROM route_audit WHERE workspace=? AND json_extract(body,'$.provider')=?
        AND json_extract(body,'$.model')=? AND json_extract(body,'$.outcome')!='excluded' ORDER BY id DESC LIMIT 100)`)
      .get(workspace, provider, model)
    return { attempts: Number(row?.attempts ?? 0), completions: Number(row?.completions ?? 0),
      latencyMs: typeof row?.latencyMs === 'number' ? row.latencyMs : undefined }
  }

  quotaSignal(bucket: string, now: number): { reasons: string[]; headroom: number | undefined } {
    const row = this.db.prepare('SELECT used,reset,limit_value,cooldown FROM quota WHERE bucket=?').get(bucket)
    if (!row) return { reasons: [], headroom: undefined }
    const cooling = Number(row.cooldown) > now
    const used = Number(row.reset) > now ? Number(row.used) : 0
    const limit = Number(row.limit_value)
    return { reasons: [...(cooling ? ['cooldown'] : []), ...(used >= limit ? ['quota'] : [])],
      headroom: Math.max(0, (limit - used) / limit) }
  }

  routeHistory(workspace: string) {
    return this.db.prepare('SELECT session,observed,body FROM route_audit WHERE workspace=? ORDER BY id DESC LIMIT 50')
      .all(workspace)
  }

  saveBenchmark(report: unknown) {
    this.db.prepare('INSERT INTO benchmark_run(observed,body) VALUES (?,?)').run(Date.now(), JSON.stringify(report))
  }

  benchmarkHistory() {
    return this.db.prepare('SELECT id,observed,body FROM benchmark_run ORDER BY id DESC LIMIT 20').all()
      .map(({ body, ...row }) => ({ ...row, report: JSON.parse(String(body)) }))
  }

  indexedFiles(workspace: string): IndexedFile[] {
    return this.db.prepare('SELECT body FROM repository_file WHERE workspace=?').all(workspace)
      .map(row => JSON.parse(String(row.body)) as IndexedFile)
  }

  replaceRepositoryIndex(workspace: string, files: IndexedFile[]) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('DELETE FROM repository_search WHERE workspace=?').run(workspace)
      this.db.prepare('DELETE FROM repository_file WHERE workspace=?').run(workspace)
      const save = this.db.prepare('INSERT INTO repository_file VALUES (?,?,?)')
      const search = this.db.prepare('INSERT INTO repository_search VALUES (?,?,?)')
      for (const file of files) {
        save.run(workspace, file.path, JSON.stringify(file))
        search.run(workspace, file.path, file.symbols.map(symbol => symbol.name).join(' '))
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  indexMatches(workspace: string, terms: string[]) {
    const query = terms.map(term => '"' + term.replaceAll('"', '""') + '"').join(' OR ')
    return this.db.prepare('SELECT path FROM repository_search WHERE workspace=? AND repository_search MATCH ? ORDER BY rank,path LIMIT 10')
      .all(workspace, query).map(row => String(row.path))
  }

  close() { this.db.close() }

  create(workspace: string, goal: string, inference: Session['inference'] = 'mock', mode?: TaskMode): Session {
    const session: Session = { id: randomUUID(), workspace, goal, state: 'queued',
      turns: [{ role: 'user', text: goal }], ...(mode ? { mode } : {}), inference, revision: 0, steps: 0, sequence: 0 }
    this.db.prepare('INSERT INTO session VALUES (?, ?, ?, ?)').run(session.id, workspace, 0, JSON.stringify(session))
    return session
  }

  list(workspace: string) {
    return this.db.prepare("SELECT id, json_extract(body, '$.state') AS state, json_extract(body, '$.goal') AS goal, json_extract(body, '$.inference') AS inference FROM session WHERE workspace=? ORDER BY rowid DESC LIMIT 50")
      .all(workspace)
  }

  load(workspace: string, id: string): Session {
    const row = this.db.prepare('SELECT body FROM session WHERE workspace=? AND id=?').get(workspace, id)
    if (!row) throw new Fault('NOT_FOUND', 'Session unavailable for this workspace')
    return JSON.parse(String(row.body)) as Session
  }

  save(session: Session, journal?: { id: string; state: 'intent' | 'done'; result?: string }) {
    const next = { ...session, revision: session.revision + 1 }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const update = this.db.prepare('UPDATE session SET revision=?, body=? WHERE id=? AND revision=?')
        .run(next.revision, JSON.stringify(next), session.id, session.revision)
      if (update.changes !== 1) throw new Fault('CONFLICT', 'Session changed elsewhere')
      if (journal?.state === 'intent') {
        this.db.prepare('INSERT INTO journal VALUES (?, ?, ?, NULL)').run(session.id, journal.id, 'intent')
      } else if (journal?.state === 'done') {
        const result = this.db.prepare("UPDATE journal SET state='done', result=? WHERE session=? AND call=? AND state='intent'")
          .run(journal.result ?? '', session.id, journal.id)
        if (result.changes !== 1) throw new Fault('CONFLICT', 'Tool intent is unavailable')
      }
      this.db.exec('COMMIT')
      session.revision = next.revision
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  journal(session: Session, id: string) {
    return this.db.prepare('SELECT state, result FROM journal WHERE session=? AND call=?').get(session.id, id)
  }

  memory(workspace: string, query?: string) {
    if (query) return this.db.prepare('SELECT id,text FROM memory WHERE workspace=? AND memory MATCH ? LIMIT 50')
      .all(workspace, '"' + query.replaceAll('"', '""') + '"')
    return this.db.prepare('SELECT id,text FROM memory WHERE workspace=? LIMIT 50').all(workspace)
  }

  remember(workspace: string, text: string) {
    const id = randomUUID()
    this.db.prepare('INSERT INTO memory VALUES (?,?,?)').run(workspace, id, text)
    return id
  }

  forget(workspace: string, id: string) {
    return this.db.prepare('DELETE FROM memory WHERE workspace=? AND id=?').run(workspace, id).changes === 1
  }
}
