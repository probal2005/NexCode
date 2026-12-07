import { expect, test } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { BridgeMessage } from '../src/protocol.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))

test('workbench streams the real mock engine, resumes history, reads Git diffs, and keeps gates', async ({ page }) => {
  const folder = mkdtempSync(join(tmpdir(), 'nexcode-desktop-'))
  let child: ChildProcessWithoutNullStreams | undefined
  let generation = 0
  try {
    const workspace = join(folder, 'NexCode Demo')
    mkdirSync(workspace)
    mkdirSync(join(workspace, 'src'))
    mkdirSync(join(workspace, 'docs'))
    const git = (args: string[]) => execFileSync('git', args, { cwd: workspace, stdio: 'ignore' })
    git(['init', '-q', '-b', 'main'])
    writeFileSync(join(workspace, 'README.md'), '# NexCode demo workspace\nRead-only workbench integration fixture.\n')
    writeFileSync(join(workspace, 'src', 'agent.ts'), 'export function planTask(goal: string) {\n  return { goal, ready: false };\n}\n')
    writeFileSync(join(workspace, 'src', 'workspace.ts'), 'export const workspaceMode = "read-only";\n')
    writeFileSync(join(workspace, 'docs', 'ARCHITECTURE.md'), '# Architecture\nEngine and desktop communicate over local JSON-RPC.\n')
    writeFileSync(join(workspace, 'package.json'), '{"name":"nexcode-demo"}\n')
    git(['add', '.'])
    git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial fixture'])
    writeFileSync(join(workspace, 'src', 'agent.ts'), 'export function planTask(goal: string) {\n  return { goal, ready: true };\n}\n')
    execFileSync(process.execPath, [join(root, 'dist', 'cli.js'), '--workspace', workspace,
      '--data-dir', join(folder, 'state'), 'rpc'], {
      cwd: root, input: [
        { jsonrpc: '2.0', id: 'fixture-plan', method: 'v1.plan', params: { goal: 'Inspect README recovery' } },
        { jsonrpc: '2.0', id: 'fixture-cancel', method: 'v1.cancel', params: { id: 'fixture-plan' } }
      ].map(value => JSON.stringify(value)).join('\n') + '\n'
    })
    const deliver = (message: BridgeMessage) => { void page.evaluate(value => window.fixtureDeliver(value), message).catch(() => {}) }
    await page.exposeFunction('fixtureOpen', () => {
      child?.kill()
      const current = ++generation
      child = spawn(process.execPath, [join(root, 'dist', 'cli.js'), '--workspace', workspace,
        '--data-dir', join(folder, 'state'), 'rpc'], { cwd: root, stdio: 'pipe' })
      child.stderr.resume()
      createInterface({ input: child.stdout }).on('line', line => deliver({ kind: 'frame', generation: current, frame: JSON.parse(line) }))
      child.once('close', () => deliver({ kind: 'closed', generation: current }))
      return { workspace, generation: current }
    })
    await page.exposeFunction('fixtureSend', async (current: number, id: string, method: string, params: object) => {
      if (current !== generation || !child) throw new Error('Disconnected')
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
    await page.goto('/test/fixture.html')
    await page.getByRole('button', { name: 'Open workspace', exact: true }).last().click()
    await expect(page.getByText('Engine connected')).toBeVisible()
    const setupGuide = page.getByRole('region', { name: 'First launch setup' })
    await setupGuide.getByRole('button', { name: 'Continue to system checks' }).click()
    await setupGuide.getByRole('button', { name: 'Check system compatibility' }).click()
    await expect(setupGuide.getByRole('list', { name: 'Setup diagnostic results' })).toContainText('Sandbox')
    await setupGuide.getByRole('button', { name: 'Continue to provider options' }).click()
    await setupGuide.getByRole('button', { name: 'Continue with mock mode' }).click()
    await setupGuide.getByRole('button', { name: 'Finish setup' }).click()
    await expect(setupGuide).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'agent.ts', exact: false })).toBeVisible()

    await page.getByLabel('Task mode').selectOption('review')
    await page.getByRole('textbox', { name: 'Task prompt' }).fill('Review the agent architecture and identify the main entry points')
    await page.getByRole('button', { name: 'Send task' }).click()
    await expect(page.getByText('Evidence reviewed:', { exact: false })).toBeVisible()
    await expect(page.getByText('Workspace tool · map')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Review outline' })).toBeVisible()
    const screenshots = process.env.NEXCODE_SCREENSHOTS
    if (screenshots) {
      mkdirSync(screenshots, { recursive: true })
      await page.screenshot({ path: join(screenshots, 'nexcode-workbench.png') })
    }

    await page.getByRole('button', { name: 'agent.ts', exact: false }).click()
    await expect(page.getByLabel('Code inspection')).toContainText('ready: true')
    await page.getByRole('button', { name: 'Scratch copy' }).click()
    await expect(page.getByLabel('Scratch editor')).toHaveAttribute('contenteditable', 'true')
    await expect(page.getByText('Scratch changes stay', { exact: false })).toBeVisible()
    await page.getByRole('button', { name: 'Inspect Git diff' }).click()
    await expect(page.getByLabel('Unified diff')).toContainText('+  return { goal, ready: true };')
    await page.getByRole('button', { name: 'Load Git history' }).click()
    await expect(page.getByRole('region', { name: 'Git history' })).toContainText('Initial fixture')
    await page.getByRole('button', { name: 'Side-by-side diff', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Side-by-side diff' })).toContainText('ready: true')
    await page.getByRole('button', { name: 'Side-by-side diff', exact: true }).click()
    await page.getByRole('button', { name: 'Start rehearsal' }).click()
    await page.getByRole('button', { name: 'Approve fixture change' }).click()
    await expect(page.getByLabel('Unified diff').last()).toContainText('+count=2')
    await page.getByRole('button', { name: 'Approve fixture change' }).click()
    await expect(page.getByText('Rehearsal completed after 2 approved changes.')).toBeVisible()
    await page.getByRole('button', { name: 'Rollback fixture checkpoints' }).click()
    await expect(page.getByText('Fixture checkpoints rolled back.')).toBeVisible()

    await page.getByRole('button', { name: 'Providers', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Providers & quotas' })).toBeVisible()
    await page.getByRole('button', { name: 'Inspect built-in tools' }).click()
    await expect(page.getByText('workspace_inventory', { exact: true })).toBeVisible()
    await expect(page.getByText('Account qualification required', { exact: false })).toBeVisible()
    await page.getByLabel('Provider', { exact: true }).selectOption('cloudflare')
    await page.getByRole('button', { name: 'Add provider' }).click()
    const setup = page.getByRole('region', { name: 'Provider setup' })
    await expect(setup).toContainText('/setup cloudflare')
    await expect(setup.getByRole('textbox')).toHaveCount(0)
    await expect(setup).toContainText('Trusted issuers')
    await page.getByRole('button', { name: 'Add provider' }).click()
    await expect(page.getByText('mock · deterministic', { exact: true }).first()).toBeVisible()
    await page.getByRole('button', { name: 'Use light theme' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    if (screenshots) await page.screenshot({ path: join(screenshots, 'nexcode-providers.png') })

    await page.getByRole('button', { name: 'Terminal', exact: true }).click()
    await page.getByRole('button', { name: 'Run diagnostics' }).click()
    await expect(page.getByLabel('Engine output')).toContainText('Sandbox initialization')
    child?.kill()
    await expect(page.getByText('Engine offline')).toBeVisible()
    await page.getByRole('button', { name: 'Settings and security' }).click()
    await expect(page.getByText('node dist/cli.js verify-local')).toBeVisible()
    await page.getByRole('button', { name: 'Reconnect engine' }).click()
    await expect(page.getByText('Engine connected')).toBeVisible()
    await expect(setupGuide).toHaveCount(0)
    await page.getByRole('button', { name: 'Sessions', exact: true }).click()
    await page.getByRole('button', { name: /Review the agent architecture/ }).click()
    await expect(page.getByText('Evidence reviewed:', { exact: false })).toBeVisible()

    await page.getByRole('button', { name: /Inspect README recovery/ }).click()
    await page.getByRole('button', { name: 'Resume session' }).click()
    await expect(page.getByText('Evidence reviewed:', { exact: false })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Resume session' })).toHaveCount(0)

    await page.setViewportSize({ width: 680, height: 750 })
    await page.getByRole('button', { name: 'Toggle sidebar' }).click()
    await expect(page.getByRole('complementary', { name: 'Workspace navigation' })).toBeVisible()
  } finally {
    child?.kill()
    rmSync(folder, { recursive: true, force: true })
  }
})
