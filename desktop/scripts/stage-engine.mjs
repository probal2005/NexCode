import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const bundle = fileURLToPath(new URL('../src-tauri/engine/', import.meta.url))
execFileSync('npm', ['run', 'build'], { cwd: repo, stdio: 'inherit' })
mkdirSync(bundle, { recursive: true })
for (const file of readdirSync(repo + 'dist')) {
  if (file.endsWith('.js') || file === 'workspace-reader') copyFileSync(repo + 'dist/' + file, bundle + file)
}
writeFileSync(bundle + 'package.json', '{"type":"module"}\n')
