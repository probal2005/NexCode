import { createHash } from 'node:crypto'
import { dirname, extname, posix } from 'node:path'
import { parseMetadata } from './syntax.js'
import { Fault } from './core.js'
import type { Store } from './store.js'
import type { Workspace } from './workspace.js'

export const modes = ['ask', 'plan', 'review', 'edit', 'agent', 'debug'] as const
export type TaskMode = typeof modes[number]
export function taskMode(value: unknown): TaskMode {
  if (typeof value !== 'string' || !modes.some(mode => mode === value)) throw new Fault('INPUT', 'Select a supported task mode')
  return value as TaskMode
}

const stepsByMode: Record<TaskMode, string[]> = {
  ask: ['Collect evidence', 'Explain relevant behavior', 'Check citations against the workspace'],
  plan: ['Map dependencies', 'Propose a sequence of changes', 'Identify validation and rollback'],
  review: ['Inspect relevant files and Git changes', 'Document findings with evidence', 'Summarize coverage gaps'],
  edit: ['Identify target files', 'Draft an edit proposal', 'Identify tests and approval requirements'],
  agent: ['Analyze dependencies', 'Propose changes and verification', 'Identify approval and rollback points'],
  debug: ['Trace affected paths', 'Form a failure hypothesis and propose a regression test', 'Propose a repair and verification']
}
export const taskSteps = (mode: TaskMode) => stepsByMode[mode].map((title, index) =>
  ({ id: index + 1, title, dependsOn: index ? [index] : [] }))

const terms = (text: string) => [...new Set(text.toLowerCase().match(/[a-z][a-z0-9_]{2,40}/g) ?? [])].slice(0, 12)
const languages = new Map(Object.entries({ '.ts': 'TypeScript', '.tsx': 'TypeScript', '.js': 'JavaScript',
  '.jsx': 'JavaScript', '.mjs': 'JavaScript', '.rs': 'Rust', '.py': 'Python', '.go': 'Go',
  '.c': 'C', '.h': 'C', '.cpp': 'C++', '.cc': 'C++', '.hpp': 'C++', '.java': 'Java', '.html': 'HTML', '.css': 'CSS', '.sql': 'SQL', '.md': 'Markdown', '.json': 'JSON', '.toml': 'TOML' }))
const maxFiles = 60

export interface IndexedFile {
  path: string; digest: string; language: string;
  symbols: { name: string; line: number }[];
  imports: string[];
  calls: string[];
}

export async function repositoryContext(workspace: Workspace, store: Store, goal: string, signal: AbortSignal) {
  const files = await workspace.inventory(signal)
  const query = terms(goal)
  const staged = new Set(await workspace.stagedPaths(signal))
  const score = (path: string) => query.filter(term => path.toLowerCase().includes(term)).length
  const candidates = files.filter(path => languages.has(extname(path)) && !path.endsWith('-lock.json') && !/^desktop\/(?:src-tauri\/(?:target|engine|gen)|test-results|playwright-report)\//.test(path))
    .map(path => ({ path, rank: 2 * score(path) + Number(staged.has(path)) })).sort((a, b) => b.rank - a.rank || a.path.localeCompare(b.path))
  const previous = new Map(store.indexedFiles(workspace.root).map(row => [row.path, row]))
  const current: IndexedFile[] = []
  let reused = 0
  for (const { path } of candidates.slice(0, maxFiles)) {
    signal.throwIfAborted()
    let source
    try { source = await workspace.read(path, signal) }
    catch (error) {
      if (!(error instanceof Fault) || signal.aborted) throw error
      continue
    }
    const digest = createHash('sha256').update('syntax-v2\0').update(source).digest('hex')
    const cached = previous.get(path)
    if (cached?.digest === digest) { current.push(cached); reused++ }
    else current.push({ path, digest, language: languages.get(extname(path))!, ...await parseMetadata(path, source) })
  }
  signal.throwIfAborted()
  if (reused !== current.length || previous.size !== current.length) store.replaceRepositoryIndex(workspace.root, current)
  const matches = query.length ? store.indexMatches(workspace.root, query) : []
  const byPath = new Map(current.map(row => [row.path, row]))
  const paths = [...new Set([...matches.filter(path => byPath.has(path)), ...byPath.keys()])].slice(0, 10)
  const relevantDirs = new Set(paths.map(path => dirname(path)))
  const candidateNames = new Set(files)
  const tooling = [
    ['package.json', 'Node.js'], ['Cargo.toml', 'Cargo'], ['pyproject.toml', 'Python packaging'],
    ['go.mod', 'Go modules'], ['desktop/src-tauri/tauri.conf.json', 'Tauri'],
    ['vite.config.ts', 'Vite'], ['next.config.js', 'Next.js']
  ].filter(([path]) => candidateNames.has(path)).map(([, name]) => name)
  const languagesFound = [...new Set(current.map(row => row.language))].sort()
  const dependencies = paths.flatMap(path => byPath.get(path)!.imports.flatMap(specifier => {
    const python = extname(path) === '.py'
    const target = python ? posix.normalize(specifier.startsWith('.') ?
      posix.join(dirname(path), specifier.slice(1).replaceAll('.', '/')) : specifier.replaceAll('.', '/')) :
      posix.normalize(posix.join(dirname(path), specifier))
    const resolved = [target, target.replace(/\.js$/, '.ts'), target.replace(/\.js$/, '.tsx'),
      target + '.ts', target + '.js', target + '/index.ts', target + '.py', target + '/__init__.py']
      .find(item => item !== path && byPath.has(item))
    return resolved ? [{ from: path, to: resolved }] : []
  })).slice(0, 20)
  const sqlSymbols = new Map<string, { to: string; symbol: string; line: number }[]>()
  for (const [path, row] of byPath) {
    if (row.language !== 'SQL') continue
    for (const symbol of row.symbols) {
      const key = symbol.name.toLowerCase()
      const items = sqlSymbols.get(key) ?? []
      items.push({ to: path, symbol: symbol.name, line: symbol.line })
      sqlSymbols.set(key, items)
    }
  }
  const sqlReferences = paths.flatMap(from => byPath.get(from)?.language === 'SQL' ?
    byPath.get(from)!.calls.flatMap(call => {
      const matches = sqlSymbols.get(call)
      return matches?.length === 1 && matches[0].to !== from ? [{ from, ...matches[0] }] : []
    }) : [])
  const references = dependencies.flatMap(({ from, to }) => byPath.get(to)!.symbols
    .filter(symbol => byPath.get(from)!.calls.includes(symbol.name))
    .map(symbol => ({ from, to, symbol: symbol.name, line: symbol.line }))).concat(sqlReferences).slice(0, 20)
  return {
    files: files.length, indexed: current.length, reused, partial: current.length < candidates.length,
    relevant: paths,
    instructions: files.filter(path => path.split('/').at(-1) === 'AGENTS.md' &&
      (dirname(path) === '.' || relevantDirs.has(dirname(path)))).slice(0, 8),
    languages: languagesFound, tooling, dependencies, references,
    symbols: paths.flatMap(path => byPath.get(path)!.symbols.filter(symbol => query.includes(symbol.name.toLowerCase()))
      .map(symbol => ({ path, symbol: symbol.name, line: symbol.line }))).slice(0, 20)
  }
}
