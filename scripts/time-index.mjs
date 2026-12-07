import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

export function measureMilliseconds(run, now = () => performance.now()) {
  const start = now()
  run()
  const elapsed = now() - start
  const milliseconds = Math.round(elapsed)
  if (elapsed < 0 || !Number.isSafeInteger(milliseconds)) {
    throw new RangeError('Invalid monotonic benchmark duration')
  }
  return milliseconds
}

if (import.meta.main) {
  const [workspace, state] = process.argv.slice(2)
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url))
  try {
    if (!workspace || !state) throw new Error('Missing benchmark fixture or state')
    const elapsed = measureMilliseconds(() => execFileSync(process.execPath,
      [cli, '--workspace', workspace, '--data-dir', state, 'repo-context', 'acceptance'],
      { stdio: 'ignore' }))
    console.log(elapsed)
  } catch {
    process.stderr.write('Index benchmark failed or returned an invalid duration\n')
    process.exitCode = 1
  }
}
