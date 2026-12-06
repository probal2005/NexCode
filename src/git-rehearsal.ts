import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Fault } from './core.js'
import { command } from './workspace.js'

const preview = {
  scope: 'new temporary repository',
  steps: ['Initialize main', 'Commit a fixture', 'Create a branch', 'Stage and unstage an edit',
    'Preview and commit the branch edit', 'Create a conflicting main edit', 'Detect and abort the conflict'],
  branch: 'proposal', commitMessage: 'Update fixture greeting'
}
const approval = createHash('sha256').update(JSON.stringify(preview)).digest('hex')

export async function gitRehearsal(digest: string | undefined, signal: AbortSignal) {
  if (digest === undefined) return { state: 'approval-required', ...preview, approval }
  if (digest !== approval) throw new Fault('PERMISSION', 'Exact disposable Git rehearsal approval required')
  signal.throwIfAborted()
  const cwd = await mkdtemp(join(tmpdir(), 'nexcode-git-rehearsal-'))
  const file = join(cwd, 'fixture.txt')
  async function git(...args: string[]) {
    return command('/usr/bin/git', ['--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false',
      '-c', 'user.name=NexCode fixture', '-c', 'user.email=fixture@example.invalid', ...args], { cwd, signal, max: 8192 })
  }
  async function expect(...args: string[]) {
    const result = await git(...args)
    if (result.code !== 0) throw new Fault('WORKSPACE', 'Disposable Git workflow could not complete')
    return result.output
  }
  try {
    await expect('init', '--quiet', '-b', 'main')
    await writeFile(file, 'base\n', { mode: 0o600 })
    await expect('add', '--', 'fixture.txt')
    await expect('commit', '--quiet', '-m', 'Initialize fixture')
    await expect('switch', '--quiet', '-c', preview.branch)
    await writeFile(file, 'proposal\n')
    await expect('add', '--', 'fixture.txt')
    const stagedDiff = await expect('diff', '--cached', '--no-ext-diff', '--no-textconv', '--', 'fixture.txt')
    await expect('restore', '--staged', '--', 'fixture.txt')
    const unstaged = await expect('diff', '--cached', '--name-only', '--', 'fixture.txt')
    if (unstaged) throw new Fault('STATE', 'Disposable fixture remained staged')
    await expect('add', '--', 'fixture.txt')
    await expect('commit', '--quiet', '-m', preview.commitMessage)
    await expect('switch', '--quiet', 'main')
    await writeFile(file, 'main\n')
    await expect('add', '--', 'fixture.txt')
    await expect('commit', '--quiet', '-m', 'Update main fixture')
    const merge = await git('merge', '--no-commit', '--no-ff', preview.branch)
    const conflicts = await expect('diff', '--name-only', '--diff-filter=U', '--')
    if (merge.code === 0 || conflicts.trim() !== 'fixture.txt') throw new Fault('STATE', 'Expected the disposable merge conflict')
    await expect('merge', '--abort')
    return { state: 'completed', stagedDiff, unstageVerified: true, conflictAborted: true,
      pullRequestDraft: { base: 'main', branch: preview.branch, title: preview.commitMessage,
        summary: 'Updates the fixture greeting. Resolve the observed fixture conflict before merging.' } }
  } finally { await rm(cwd, { recursive: true, force: true }) }
}
