import { chmodSync, copyFileSync, cpSync, createReadStream, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const archive = process.env.NEXCODE_NODE_ARCHIVE
if (process.env.NEXCODE_REQUIRE_BUNDLED_NODE === '1' && !archive) {
  throw new Error('Set NEXCODE_NODE_ARCHIVE to the official Node.js v24.22.3 Linux x64 archive')
}

const repo = fileURLToPath(new URL('../../', import.meta.url))
const bundle = fileURLToPath(new URL('../src-tauri/engine/', import.meta.url))
execFileSync('npm', ['run', 'build'], { cwd: repo, stdio: 'inherit' })
mkdirSync(bundle, { recursive: true })
for (const file of readdirSync(repo + 'dist')) {
  if (file.endsWith('.js') || file === 'workspace-reader') copyFileSync(repo + 'dist/' + file, bundle + file)
}
chmodSync(bundle + 'workspace-reader', 0o755)
writeFileSync(bundle + 'package.json', '{"type":"module"}\n')

const lock = JSON.parse(readFileSync(repo + 'package-lock.json', 'utf8'))
for (const [path, entry] of Object.entries(lock.packages)) {
  if (!path || entry.dev || /^node_modules\/(?:@types\/|tree-sitter-wasms$|web-tree-sitter$)/.test(path)) continue
  if (!/^node_modules\/(?:@[\w-]+\/)?[\w-]+$/.test(path)) throw new Error('Unexpected runtime dependency layout')
  cpSync(repo + path, bundle + path, { recursive: true })
}

const { grammars } = await import('../../dist/syntax.js')
for (const [name, files] of [
  ['web-tree-sitter', ['package.json', 'LICENSE', 'tree-sitter.js', 'tree-sitter.cjs', 'tree-sitter.wasm']],
  ['tree-sitter-wasms', ['package.json', 'LICENSE', ...[...new Set(Object.values(grammars))]
    .map(language => `out/tree-sitter-${language}.wasm`)]]
]) {
  mkdirSync(bundle + 'node_modules/' + name + '/out', { recursive: true })
  for (const file of files) copyFileSync(repo + 'node_modules/' + name + '/' + file, bundle + 'node_modules/' + name + '/' + file)
}

if (archive) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(archive)) hash.update(chunk)
  if (hash.digest('hex') !== '4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb') {
    throw new Error('Node archive must match the pinned official v24.22.3 Linux x64 checksum')
  }
  const prefix = 'node-v24.22.3-linux-x64/'
  for (const [member, file] of [['bin/node', 'node'], ['LICENSE', 'LICENSE']]) {
    const contents = execFileSync('/usr/bin/tar', ['-xOJf', archive, prefix + member], { maxBuffer: 160 * 1024 * 1024 })
    writeFileSync(bundle + file, contents)
  }
  chmodSync(bundle + 'node', 0o755)
} else {
  rmSync(bundle + 'node', { force: true })
  rmSync(bundle + 'LICENSE', { force: true })
}
