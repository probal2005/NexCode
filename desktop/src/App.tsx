import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Activity as ActivityIcon, ArrowUp, ChevronDown, CircleHelp, FileCode2, FolderOpen, GitBranch, GitCompareArrows, History, Layers3, ListChecks, LockKeyhole, Menu, Moon, Plus, RefreshCw, Search, Settings, ShieldCheck, Sparkles, Square, Sun, Terminal, X } from 'lucide-react'
import { EngineClient } from './protocol.ts'
import type { Activity, BridgeTransport, Catalog, Check, GitInfo, Model, Quotas, Review, Routing, Session, SessionSummary, TaskMode, GitHistory } from './protocol.ts'
const Editor = lazy(async () => ({ default: (await import('./Editor.tsx')).Editor }))

type Panel = 'Activity' | 'Editor' | 'Diff' | 'Terminal' | 'Providers' | 'Security'
type BrowserTab = 'Files' | 'Sessions'
const msg = (error: unknown) => error instanceof Error ? error.message : typeof error === 'string' ? error : 'The operation failed.'
const display = (value: string) => value.replaceAll('-', ' ')
const time = (value: number) => new Date(value).toLocaleString()
const basename = (path: string) => path.split('/').at(-1) || path
const tabs: { name: Panel; icon: typeof ActivityIcon }[] = [
  { name: 'Activity', icon: ActivityIcon }, { name: 'Editor', icon: FileCode2 }, { name: 'Diff', icon: GitCompareArrows },
  { name: 'Terminal', icon: Terminal }, { name: 'Providers', icon: Layers3 }, { name: 'Security', icon: ShieldCheck }
]
const taskModes: { id: TaskMode; label: string }[] = [
  { id: 'ask', label: 'Ask' }, { id: 'plan', label: 'Plan' }, { id: 'review', label: 'Review' },
  { id: 'edit', label: 'Edit proposal' }, { id: 'agent', label: 'Agent proposal' }, { id: 'debug', label: 'Debug' }
]
const starter = ['Map the architecture', 'Review security boundaries', 'Find the test entry points']

function Diff({ diff }: { diff: string }) {
  return <pre className="diff-code" tabIndex={0} aria-label="Unified diff">{diff.split('\n').map((line, i) =>
    <span key={i} className={line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@') ? 'diff-head' :
      line.startsWith('+') ? 'diff-add' : line.startsWith('-') ? 'diff-del' : undefined}>{line || ' '}{'\n'}</span>)}</pre>
}

function SplitDiff({ diff }: { diff: string }) {
  const rows: { before: string; after: string; changed?: boolean }[] = []
  const lines = diff.trimEnd().split('\n')
  let hunk = false
  for (let index = 0; index < lines.length;) {
    const line = lines[index]
    if (line.startsWith('@@')) hunk = true
    if (!hunk || !/^[+-]/.test(line)) {
      rows.push({ before: line, after: line })
      index++
      continue
    }
    const before: string[] = []
    const after: string[] = []
    while (index < lines.length && /^[+-]/.test(lines[index])) {
      const changed = lines[index++]
      ;(changed[0] === '-' ? before : after).push(changed)
    }
    for (let row = 0; row < Math.max(before.length, after.length); row++) {
      rows.push({ before: before[row] ?? '', after: after[row] ?? '', changed: true })
    }
  }
  return <div className="split-diff" role="region" aria-label="Side-by-side diff" tabIndex={0}>
    <strong>Before</strong><strong>After</strong>
    {rows.map((row, index) => <div className="split-row" key={index}>
      <code className={row.changed && row.before ? 'diff-del' : undefined}>{row.before || ' '}</code>
      <code className={row.changed && row.after ? 'diff-add' : undefined}>{row.after || ' '}</code>
    </div>)}
  </div>
}

function Notice({ children }: { children: React.ReactNode }) {
  return <div className="notice"><LockKeyhole size={15} /> <span>{children}</span></div>
}

export function App({ transport }: { transport: BridgeTransport }) {
  const [theme, setTheme] = useState(() => localStorage.getItem('nexcode-theme') === 'light' ? 'light' : 'dark')
  const [path, setPath] = useState('')
  const [connected, setConnected] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState('')
  const [files, setFiles] = useState<string[]>([])
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [taskMode, setTaskMode] = useState<TaskMode>('plan')
  const [gitHistory, setGitHistory] = useState<GitHistory>()
  const [loadingGit, setLoadingGit] = useState(false)
  const [git, setGit] = useState<GitInfo>()
  const [panel, setPanel] = useState<Panel>('Activity')
  const [browse, setBrowse] = useState<BrowserTab>('Files')
  const [filter, setFilter] = useState('')
  const [nav, setNav] = useState(false)
  const [session, setSession] = useState<Session>()
  const [objective, setObjective] = useState('')
  const [goal, setGoal] = useState('')
  const [text, setText] = useState('')
  const [activities, setActivities] = useState<Activity[]>([])
  const [busy, setBusy] = useState('')
  const [openFiles, setOpenFiles] = useState<string[]>([])
  const [splitDiff, setSplitDiff] = useState(false)
  const [file, setFile] = useState('')
  const [contents, setContents] = useState('')
  const [draft, setDraft] = useState('')
  const [scratch, setScratch] = useState(false)
  const [diff, setDiff] = useState<string>()
  const [kind, setKind] = useState<'staged' | 'worktree'>('worktree')
  const [review, setReview] = useState<Review>()
  const [reviewing, setReviewing] = useState(false)
  const [catalog, setCatalog] = useState<Catalog>()
  const [provider, setProvider] = useState('')
  const [models, setModels] = useState<Model[]>([])
  const [model, setModel] = useState('')
  const [quotaNow, setQuotaNow] = useState(Date.now)
  const [tools, setTools] = useState<{ name: string; description: string }[]>()
  const [quotas, setQuotas] = useState<Quotas>()
  const [firstLaunch, setFirstLaunch] = useState(() => localStorage.getItem('nexcode-setup-v1') !== 'done')
  const [setupStep, setSetupStep] = useState<'workspace' | 'diagnostics' | 'provider' | 'permissions'>('workspace')
  const [setupOpen, setSetupOpen] = useState(false)
  const [issuers, setIssuers] = useState<{ id: string; revoked: number }[]>([])
  const [routes, setRoutes] = useState<Routing[]>([])
  const [checks, setChecks] = useState<Check[]>([])
  const [diagnosing, setDiagnosing] = useState(false)
  const [output, setOutput] = useState<string[]>([])
  const editorRequest = useRef(0)
  const diffRequest = useRef(0)
  const threadRef = useRef<HTMLDivElement>(null)
  const [client] = useState(() => new EngineClient(transport, () => {
    setConnected(false)
    setOutput(old => [...old, 'Engine disconnected. Reconnect to reload saved sessions.'])
  }))

  const report = (reason: unknown) => setError(msg(reason))
  const refreshSessions = async () => setSessions(await client.request('v1.sessions', {}).promise)
  const refreshProviders = async () => {
    const [next, usage, history, trust] = await Promise.all([
      client.request('v2.providers.catalog', {}).promise, client.request('v2.providers.quotas', {}).promise,
      client.request('v2.routing.history', {}).promise, client.request('v1.trust.list', {}).promise
    ])
    setCatalog(next); setQuotas(usage); setRoutes(history); setIssuers(trust)
    setProvider(old => old || next.providers[0]?.id || '')
  }
  const connect = async (reconnect = false) => {
    setConnecting(true)
    setError('')
    try {
      const opened = await client.connect(reconnect)
      if (!opened) return
      editorRequest.current++; diffRequest.current++
      setPath(opened.workspace); setSession(undefined); setObjective(''); setText(''); setActivities([])
      setFiles([]); setSessions([]); setOpenFiles([]); setFile(''); setContents(''); setDraft(''); setScratch(false)
      setDiff(undefined); setReview(undefined); setChecks([]); setTools(undefined); setGit(undefined); setGitHistory(undefined)
      setCatalog(undefined); setProvider(''); setQuotas(undefined); setRoutes([]); setIssuers([]); setSetupOpen(false)
      const tree = await client.request('v1.inventory', {}).promise
      setFiles(tree)
      setConnected(true)
      setOutput(['Engine connected over local stdio.', 'Workspace opened in read-only mode.'])
      const results = await Promise.allSettled([
        refreshSessions(), refreshProviders(), client.request('v1.git', {}).promise.then(setGit)
      ])
      const failure = results.find(result => result.status === 'rejected')
      if (failure?.status === 'rejected') report(failure.reason)
    } catch (reason) { setConnected(false); report(reason) }
    finally { setConnecting(false) }
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('nexcode-theme', theme)
  }, [theme])
  useEffect(() => {
    if (!provider || !connected) return
    let stale = false
    setModels([]); setModel('')
    client.request('v2.providers.models', { id: provider }).promise.then(result => {
      if (!stale) setModels(result.models)
    }).catch(reason => { if (!stale) setError(msg(reason)) })
    return () => { stale = true }
  }, [client, connected, provider])
  useEffect(() => {
    const thread = threadRef.current
    if (thread && busy) thread.scrollTop = thread.scrollHeight
  }, [text, activities, busy])

  const clearThread = () => {
    setSession(undefined); setObjective(''); setText(''); setActivities([]); setGoal('')
  }
  useEffect(() => {
    if (panel !== 'Providers') return
    const timer = window.setInterval(() => setQuotaNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [panel])

  const run = async (resume?: Session, prompt?: string) => {
    if (busy || !connected) return
    const value = (prompt ?? goal).trim()
    if (!resume && !value) return
    setError(''); setPanel('Activity'); setNav(false)
    setSession(resume); setObjective(resume?.goal ?? value); setGoal(''); setText(''); setActivities([])
    const listener = (entry: Activity) => {
      if (entry.type === 'delta') setText(old => old + (entry.data.text ?? ''))
      else setActivities(old => [...old.slice(-79), entry])
      if (entry.type === 'result' && entry.data.error) setError(entry.data.error.message)
      if (entry.type === 'state' || entry.type === 'tool') setOutput(old => [...old.slice(-79),
        entry.type === 'state' ? `Agent state: ${entry.data.state}` : `Read-only tool: ${entry.data.name}`])
    }
    const request = resume ? client.request('v1.resume', { id: resume.id }, listener) :
      client.request('v2.agent.task', { goal: value, mode: taskMode }, listener)
    setBusy(request.id)
    try { setSession(await request.promise) }
    catch (reason) { report(reason) }
    finally {
      setBusy('')
      void refreshSessions().catch(report)
    }
  }

  const openSession = async (id: string) => {
    setError('')
    try {
      const saved = await client.request('v1.session', { id }).promise
      setSession(saved); setObjective(saved.goal); setText(''); setActivities([]); setPanel('Activity'); setNav(false)
    } catch (reason) { report(reason) }
  }

  const openFile = async (name: string) => {
    const sequence = ++editorRequest.current
    diffRequest.current++
    setOpenFiles(old => old.includes(name) ? old : [...old.slice(-7), name])
    setFile(name); setContents(''); setDraft(''); setScratch(false); setDiff(undefined); setPanel('Editor'); setNav(false)
    try {
      const data = await client.request('v1.read', { path: name }).promise
      if (sequence === editorRequest.current) { setContents(data); setDraft(data) }
    } catch (reason) { if (sequence === editorRequest.current) report(reason) }
  }

  const readDiff = async (mode = kind) => {
    if (!file) return
    const sequence = ++diffRequest.current
    setKind(mode); setDiff(undefined)
    try {
      const result = await client.request(mode === 'staged' ? 'v1.diff' : 'v1.diff.worktree', { path: file }).promise
      if (sequence === diffRequest.current) setDiff(result)
    } catch (reason) { if (sequence === diffRequest.current) report(reason) }
  }

  const sandbox = async () => {
    setDiagnosing(true)
    try {
      const result = await client.request('v1.diagnostics', {}).promise
      setChecks(result.checks)
      setOutput(old => [...old.slice(-60), ...result.checks.map(check => `[${check.status}] ${check.check} · ${check.detail}`)])
    } catch (reason) { report(reason) }
    finally { setDiagnosing(false) }
  }

  const finishSetup = () => {
    localStorage.setItem('nexcode-setup-v1', 'done')
    setFirstLaunch(false)
  }

  const rehearse = async (approve?: string) => {
    setReviewing(true)
    try {
      setReview(await (approve ? client.request('v1.rehearsal.approve', { digest: approve }).promise :
        client.request('v1.rehearsal.start', {}).promise))
    } catch (reason) { report(reason) }
    finally { setReviewing(false) }
  }

  const taskState = activities.findLast(item => item.type === 'state')?.data.state ?? session?.state
  const route = activities.findLast(item => item.type === 'route')?.data.provider
  const answer = session?.answer ?? text
  const recoverable = session && session.state !== 'completed' && session.state !== 'failed'
  const project = path ? basename(path) : 'Workspace'
  const shownFiles = files.filter(name => name.toLowerCase().includes(filter.toLowerCase()))
  const chosen = catalog?.providers.find(item => item.id === provider)
  const showPanel = (name: Panel) => {
    setPanel(name)
    if (name === 'Diff' && file) void readDiff()
    if (name === 'Providers' && connected) void refreshProviders().catch(report)
  }

  return <div className="shell">
    <a className="skip" href="#workbench">Skip to workbench</a>
    <header className="topbar">
      <div className="branding"><button className="icon mobile-nav" aria-label="Toggle sidebar" aria-expanded={nav} onClick={() => setNav(!nav)}><Menu size={19} /></button>
        <span className="brand-mark"><Terminal size={19} strokeWidth={2.6} /></span><strong>NexCode<span> AI</span></strong>
      </div>
      <div className="top-context"><span className="slash">/</span><FolderOpen size={15} /><span>{path ? project : 'No workspace open'}</span>
        {git?.repository && <><span className="slash">/</span><GitBranch size={14} /><span>{git.revision?.slice(0, 7) ?? 'No commit'}</span></>}
      </div>
      <div className="top-actions">
        <span className="connection"><i className={connected ? 'online' : ''} />{connected ? 'Engine connected' : 'Engine offline'}</span>
        <button className="icon" aria-label={theme === 'dark' ? 'Use light theme' : 'Use dark theme'} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
        <button className="icon" aria-label="Settings and security" onClick={() => setPanel('Security')}><Settings size={18} /></button>
      </div>
    </header>

    <div className="layout">
      <aside className={`sidebar ${nav ? 'visible' : ''}`} aria-label="Workspace navigation">
        <div className="side-top">
          <div className="side-title">WORKSPACE <button className="icon tiny" aria-label="Open workspace" disabled={connecting || !!busy} onClick={() => void connect()}><FolderOpen size={17} /></button></div>
          <button className="workspace-select" onClick={() => void connect()} disabled={connecting || !!busy}>
            <span className="workspace-icon"><FolderOpen size={17} /></span>
            <span>{path ? project : 'Open a folder'}<small>{path ? 'Local workspace' : 'Choose a local workspace'}</small></span><ChevronDown size={15} />
          </button>
          <button className="new-chat" disabled={!!busy || !connected} onClick={() => { clearThread(); setPanel('Activity'); setNav(false) }}><Plus size={17} /> New session</button>
        </div>
        <div className="side-tabs" aria-label="Workspace views">
          {(['Files', 'Sessions'] as const).map(name => <button key={name} aria-pressed={browse === name} onClick={() => setBrowse(name)}>{name === 'Files' ? <FileCode2 size={15} /> : <History size={15} />}{name}</button>)}
        </div>
        {browse === 'Files' ? <>
          <label className="search"><Search size={15} /><input aria-label="Filter files" value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filter files…" /></label>
          <div className="tree">
            {shownFiles.length ? shownFiles.map(name => <button key={name} title={name} aria-current={file === name ? 'true' : undefined} onClick={() => void openFile(name)}>
              <FileCode2 size={15} /><span>{basename(name)}{name.includes('/') && <small>{name.slice(0, name.lastIndexOf('/'))}</small>}</span>
            </button>) : <p>{connected ? 'No matching files.' : 'Open a workspace to browse files.'}</p>}
          </div>
        </> : <div className="tree">
          {sessions.length ? sessions.map(entry => <button key={entry.id} disabled={!!busy} aria-current={session?.id === entry.id ? 'true' : undefined} onClick={() => void openSession(entry.id)}>
            <History size={15} /><span>{entry.goal || entry.id.slice(0, 10)}<small>{display(entry.state)}</small></span>
          </button>) : <p>No saved sessions.</p>}
        </div>}
        <div className="side-bottom"><ShieldCheck size={17} /><span><b>Read-only workspace</b><small>Strict zero-cost policy</small></span></div>
      </aside>

      <main className="main" id="workbench">
        <nav className="work-tabs" aria-label="Workbench panels">
          {tabs.map(({ name, icon: Icon }) => <button key={name} aria-pressed={panel === name} onClick={() => showPanel(name)}><Icon size={16} />{name}</button>)}
        </nav>
        {error && <div className="error" role="alert"><span>{error}</span><button className="icon tiny" aria-label="Dismiss error" onClick={() => setError('')}><X size={16} /></button></div>}

        {panel === 'Activity' && firstLaunch && <section className="setup-guide" aria-label="First launch setup">
          <div className="panel-head"><div><h2>Set up NexCode</h2><p>Start with a local workspace and choose how to qualify a provider.</p></div>
            <button type="button" className="secondary" onClick={finishSetup}>Skip setup</button></div>
          {setupStep === 'workspace' && <>
            <p>{connected ? 'Workspace connected through the native bridge.' : 'Choose a workspace using the system folder picker.'}</p>
            <button type="button" className="secondary" disabled={!connected} onClick={() => setSetupStep('diagnostics')}>Continue to system checks</button>
          </>}
          {setupStep === 'diagnostics' && <>
            <button type="button" className="secondary" disabled={!connected || diagnosing} onClick={() => void sandbox()}>
              {diagnosing ? 'Checking…' : 'Check system compatibility'}
            </button>
            {checks.length > 0 && <ul aria-label="Setup diagnostic results">{checks.map(check =>
              <li key={check.check}>{check.check} · {check.status}</li>)}</ul>}
            <button type="button" className="secondary" disabled={!checks.length || diagnosing}
              onClick={() => setSetupStep('provider')}>Continue to provider options</button>
          </>}
          {setupStep === 'provider' && <>
            <p>The deterministic mock is available now. Cloudflare and Groq require account evidence and a signed synthetic permit.</p>
            <button type="button" className="secondary" disabled={!connected} onClick={() => showPanel('Providers')}>Open provider setup</button>
            <button type="button" className="secondary" onClick={() => setSetupStep('permissions')}>Continue with mock mode</button>
          </>}
          {setupStep === 'permissions' && <>
            <p>Workspace access is read-only. Commands, writes and live inference remain gated. Model selection for this desktop session is deterministic mock.</p>
            <button type="button" className="primary" onClick={finishSetup}>Finish setup</button>
          </>}
        </section>}

        {panel === 'Activity' && <>
          <section className="thread" aria-label="Conversation" ref={threadRef}>
            {!path && <div className="welcome">
              <span className="hero-icon"><Terminal size={29} /></span>
              <h1>Open a workspace</h1><p>Explore a codebase, review changes, or ask NexCode to plan your next task.</p>
              <button className="primary" disabled={connecting} onClick={() => void connect()}><FolderOpen size={16} />{connecting ? 'Opening…' : 'Open workspace'}</button>
            </div>}
            {path && !objective && <div className="welcome">
              <span className="hero-icon"><Sparkles size={27} /></span><h1>What are we working on?</h1>
              <p>Ask NexCode to inspect your workspace or plan a change.</p>
              <div className="starter">{starter.map(item => <button key={item} disabled={!connected} onClick={() => void run(undefined, item)}>{item}<ArrowUp size={13} /></button>)}</div>
            </div>}
            {objective && <div className="conversation">
              <article className="message user"><div className="avatar">Y</div><div><h2>You</h2><p>{objective}</p></div></article>
              <article className="message agent"><div className="avatar"><Terminal size={17} /></div><div className="message-body">
                <div className="message-name"><h2>NexCode</h2><small>{session?.inference === 'qualified' ? 'Qualified CLI session' : 'Mock session'}</small></div>
                {activities.filter(item => item.type === 'tool' || item.type === 'route').map(item =>
                  <div className="activity-line" key={item.sequence}><ActivityIcon size={14} />{item.type === 'tool' ? `Workspace tool · ${item.data.name}` : `Provider · ${item.data.provider}`}</div>)}
                {session?.turns.filter(turn => turn.role === 'assistant' && turn.call).map((turn, index) =>
                  !activities.length && <div className="activity-line" key={index}><ActivityIcon size={14} />Workspace tool · {turn.call?.name}</div>)}
                {session?.plan && <section aria-label="Task outline">
                  <h3>{taskModes.find(item => item.id === session.mode)?.label} outline</h3>
                  <ol>{session.plan.map(step => <li key={step.id}>{step.title}</li>)}</ol>
                </section>}
                {answer && <p aria-live="polite" className="answer">{answer}</p>}
                {busy && <div role="status" className="activity-line"><span className="pulse" />{taskState ? display(taskState) : 'Starting task'}</div>}
                {recoverable && <button className="secondary" disabled={!!busy || !connected || session.inference === 'qualified'} onClick={() => void run(session)}><RefreshCw size={15} /> Resume session</button>}
                {recoverable && session.inference === 'qualified' && <Notice>Resume qualified sessions in the authorized CLI.</Notice>}
              </div></article>
            </div>}
          </section>
          <div className="composer-wrap">
            <form className="composer" onSubmit={e => { e.preventDefault(); void run() }}>
              <textarea value={goal} onChange={e => setGoal(e.target.value)} maxLength={2000} aria-label="Task prompt" placeholder="Ask NexCode to inspect or plan…" onKeyDown={e => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !busy) { e.preventDefault(); void run() }
              }} />
              <div className="composer-bar">
                <button type="button" className="model-button" onClick={() => showPanel('Providers')}><Layers3 size={15} /> Deterministic mock <ChevronDown size={13} /></button>
                <select aria-label="Task mode" value={taskMode} disabled={!!busy}
                  onChange={event => setTaskMode(event.target.value as TaskMode)}>
                  {taskModes.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
                <span className="composer-spacer" />
                {busy ? <button type="button" className="submit" aria-label="Cancel task" onClick={() => void client.request('v1.cancel', { id: busy }).promise.catch(report)}><Square size={16} /></button> :
                  <button type="submit" className="submit" aria-label="Send task" disabled={!connected || !!connecting || !goal.trim()}><ArrowUp size={19} /></button>}
              </div>
            </form>
            {path && !connected ? <button className="link-button" onClick={() => void connect(true)} disabled={connecting}>Reconnect engine</button> :
              <div className="composer-note"><LockKeyhole size={12} /> Read-only planning <span>Ctrl + Enter to send</span></div>}
          </div>
        </>}

        {panel === 'Editor' && <section className="panel">
          <div className="panel-head"><div><h1>Editor</h1><p>{file || 'Select a workspace file to inspect.'}</p></div>{file && <button className="secondary" onClick={() => { setDraft(contents); setScratch(!scratch) }}>{scratch ? 'Discard scratch' : 'Scratch copy'}</button>}</div>
          {openFiles.length > 0 && <div className="segments editor-tabs" role="group" aria-label="Open files">
            {openFiles.map(path => <button type="button" key={path} title={path} aria-pressed={path === file}
              onClick={() => { if (path !== file) void openFile(path) }}>{basename(path)}</button>)}
          </div>}
          {file && <><Notice>{scratch ? 'Scratch changes stay in memory and cannot write to the workspace.' : 'Workspace source is read-only.'}</Notice>
            <Suspense fallback={<p role="status" className="muted">Loading editor…</p>}><Editor text={scratch ? draft : contents} onChange={value => { if (scratch) setDraft(value) }} editable={scratch} label={scratch ? 'Scratch editor' : 'Code inspection'} /></Suspense>
            <button className="secondary" onClick={() => showPanel('Diff')}><GitCompareArrows size={16} /> Inspect Git diff</button></>}
        </section>}

        {panel === 'Diff' && <section className="panel">
          <div className="panel-head"><div><h1>Diff review</h1><p>{file || 'Select a file to inspect its Git diff.'}</p></div></div>
          <button type="button" className="secondary" disabled={!connected || loadingGit} onClick={() => {
            setLoadingGit(true)
            void client.request('v2.git.history', {}).promise.then(setGitHistory).catch(report).finally(() => setLoadingGit(false))
          }}><History size={16} /> {loadingGit ? 'Loading history…' : 'Load Git history'}</button>
          {gitHistory && <section aria-label="Git history">
            <h2>{gitHistory.repository ? gitHistory.branch ?? 'Detached HEAD' : 'No Git repository'}</h2>
            {gitHistory.commits.map(commit => <p key={commit.id}><code>{commit.id.slice(0, 8)}</code> {commit.subject}</p>)}
          </section>}
          <Notice>Workspace edits require filesystem qualification. Approval is available for the disposable rehearsal.</Notice>
          {file && <><div className="segments">{(['worktree', 'staged'] as const).map(mode => <button key={mode} aria-pressed={kind === mode} onClick={() => void readDiff(mode)}>{mode === 'worktree' ? 'Working tree' : 'Staged'}</button>)}</div>
            {diff && <button type="button" className="secondary" aria-pressed={splitDiff}
              onClick={() => setSplitDiff(split => !split)}>Side-by-side diff</button>}
            {diff ? (splitDiff ? <SplitDiff diff={diff} /> : <Diff diff={diff} />) : diff === '' ? <p className="muted">No changes in this view.</p> : null}</>}
          <div className="panel-head subsection"><div><h2>Approval rehearsal</h2><p>The engine applies approved changes to an in-memory fixture.</p></div>
            <button className="secondary" disabled={!connected || reviewing} onClick={() => void rehearse()}>Start rehearsal</button></div>
          {review?.preview && <>{review.preview.changes.map(change => <Diff key={change.path} diff={change.diff} />)}
            <button className="primary" disabled={reviewing} onClick={() => void rehearse(review.preview?.digest)}>Approve fixture change</button></>}
          {review && review.attempts > 0 && review.state !== 'rolled-back' &&
            <button type="button" className="secondary" disabled={!connected || reviewing} onClick={() => {
              setReviewing(true)
              void client.request('v2.rehearsal.rollback', {}).promise.then(setReview).catch(report).finally(() => setReviewing(false))
            }}>Rollback fixture checkpoints</button>}
          {review?.state === 'rolled-back' && <p role="status">Fixture checkpoints rolled back.</p>}
          {review?.state === 'complete' && <><p role="status">Rehearsal completed after {review.attempts} approved changes.</p>{review.diff?.map(value => <Diff key={value} diff={value} />)}</>}
        </section>}

        {panel === 'Terminal' && <section className="panel">
          <div className="panel-head"><div><h1>Execution output</h1><p>Engine activity and sandbox diagnostics.</p></div>
            <button className="secondary" disabled={!connected || diagnosing} onClick={() => void sandbox()}><RefreshCw size={15} /> {diagnosing ? 'Checking…' : 'Run diagnostics'}</button></div>
          <Notice>Command execution requires Ubuntu sandbox qualification. Host commands are unavailable.</Notice>
          <pre className="terminal-output" tabIndex={0} aria-label="Engine output">{output.join('\n') || 'No output yet.'}</pre>
        </section>}

        {panel === 'Providers' && <section className="panel">
          <div className="panel-head"><div><h1>Providers &amp; quotas</h1><p>Signed metadata, account limits, and recorded routing decisions.</p></div>
            <button className="secondary" disabled={!connected} onClick={() => void refreshProviders().catch(report)}><RefreshCw size={15} /> Refresh</button></div>
          <Notice>Desktop sessions use the deterministic mock. Live activation requires a qualified account, model and workspace permit through the secure CLI.</Notice>
          <div className="metrics"><div><small>Registry</small><strong>{catalog?.signatureCurrent ? `v${catalog.version}` : 'Unverified'}</strong></div><div><small>Catalog providers</small><strong>{catalog?.providers.length ?? '—'}</strong></div><div><small>Quota windows</small><strong>{quotas?.windows.length ?? '—'}</strong></div></div>
          <div className="pickers">
            <label>Provider <select aria-label="Provider" value={provider} onChange={e => setProvider(e.target.value)} disabled={!catalog}><option value="">Select a provider</option>{catalog?.providers.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</select></label>
            <label>Model metadata <select value={model} onChange={e => setModel(e.target.value)} disabled={!models.length}><option value="">{models.length ? 'Inspect model' : 'No reviewed models'}</option>{models.map(row => <option key={row.id}>{row.id}</option>)}</select></label>
          </div>
          {chosen && <p className="muted">{chosen.label} · {display(chosen.state)} · Account {chosen.accountQualified ? 'qualified' : 'qualification required'}</p>}
          {models.filter(row => row.id === model).map(row => <p key={row.id}>{row.contextTokens ?? 'Unknown'} context tokens · Tools {row.tools ? 'supported' : 'unavailable'} · Streaming {row.streaming ? 'supported' : 'unavailable'}</p>)}
          <button type="button" className="secondary" aria-expanded={setupOpen}
            onClick={() => setSetupOpen(open => !open)} disabled={!chosen}><Plus size={15} /> Add provider</button>
          {setupOpen && chosen && <section aria-label="Provider setup">
            <h2>Set up {chosen.label}</h2>
            {chosen.id === 'cloudflare' || chosen.id === 'groq' ? <>
              <p>Review account billing, model capabilities, and synthetic data terms before authorizing a probe.</p>
              <p>Official documentation <code>{chosen.id === 'cloudflare' ?
                'https://developers.cloudflare.com/workers-ai/' : 'https://console.groq.com/docs/overview'}</code></p>
              <p>API tokens <code>{chosen.id === 'cloudflare' ?
                'https://dash.cloudflare.com/profile/api-tokens' : 'https://console.groq.com/keys'}</code></p>
              <p>Start NexCode chat for this workspace in your terminal and enter <code>/setup {chosen.id}</code>.
                The terminal handles hidden input, issuer selection, signing, Secret Service, and probe approval.</p>
            </> : <Notice>Account qualification is unavailable for this provider. Catalog metadata can be inspected offline.</Notice>}
            <h2>Trusted issuers</h2>
            {issuers.length ? <ul>{issuers.map(issuer => <li key={issuer.id}><code>{issuer.id}</code> · {issuer.revoked ? 'Revoked' : 'Enrolled'}</li>)}</ul> :
              <p className="muted">No issuers recorded in this state store.</p>}
          </section>}
          <h2>Account quotas</h2>
          {quotas?.accounts.length ? quotas.accounts.map((row, index) => <div key={index} className="data-row"><b>{row.provider ?? 'Account'}</b><span>{row.reset > quotaNow ? row.used : 0} / {row.requestLimit} requests</span><small>{row.cooldown > quotaNow ? `Cooldown: ${Math.ceil((row.cooldown - quotaNow) / 1000)}s` :
            row.reset > quotaNow ? `Resets in ${Math.ceil((row.reset - quotaNow) / 1000)}s` : 'Window expired' } · {row.reportedLifetimeTokens ?? 0} reported lifetime tokens</small></div>) :
            <p className="muted">No account usage recorded in this state store.</p>}
          {quotas?.windows.map((row, index) => <div key={index} className="data-row"><b>{row.provider}</b><span>{row.remaining} / {row.ceiling} {row.unit} remaining</span><small>{time(row.reset)}</small></div>)}
          <h2>Local tools</h2>
          <p className="muted">External MCP servers require an isolated connector. The built-in broker only grants workspace inventory.</p>
          <button type="button" className="secondary" disabled={!connected} onClick={() =>
            void client.request('v2.mcp.tools', {}).promise.then(result => setTools(result.tools)).catch(report)}>
            Inspect built-in tools
          </button>
          {tools?.map(tool => <p key={tool.name}><code>{tool.name}</code> · {tool.description}</p>)}
          <h2>Routing activity</h2>
          {routes.length ? routes.slice(0, 20).map((row, index) => <div key={index} className="data-row"><b>{row.provider} · {row.model}</b><span>{display(row.outcome)}</span><small>{row.reasons?.join(', ') || (row.latencyMs === undefined ? time(row.observed) : `${row.latencyMs} ms`)}</small></div>) :
            <p className="muted">No routing activity loaded.</p>}
        </section>}

        {panel === 'Security' && <section className="panel">
          <div className="panel-head"><div><h1>Settings &amp; security</h1><p>Workspace permissions and system readiness.</p></div></div>
          <button type="button" className="secondary" onClick={() => {
            setFirstLaunch(true); setSetupStep('workspace'); showPanel('Activity')
          }}>Review first launch setup</button>
          <div className="data-row"><b>Appearance</b><div className="segments"><button aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>Dark</button><button aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>Light</button></div></div>
          <div className="data-row"><b>Workspace access</b><span>Read-only engine broker</span></div>
          <div className="data-row"><b>Provider credentials</b><span>Managed in the authorized CLI</span></div>
          <div className="data-row"><b>Billing policy</b><span>Strict zero-cost · live routes require permits</span></div>
          <div className="panel-head subsection"><div><h2>System checks</h2><p>Sandbox initialization is separate from isolation acceptance.</p></div><button className="secondary" disabled={!connected || diagnosing} onClick={() => void sandbox()}>{diagnosing ? 'Checking…' : 'Run diagnostics'}</button></div>
          <div className="notice"><ShieldCheck size={15} /><span>Diagnostics check this host. For disposable isolation, mutation, and keyring checks, run <code>node dist/cli.js verify-local</code> in the Ubuntu terminal. Passing fixtures leaves activation gated.</span></div>
          {checks.map(check => <div key={check.check} className="data-row"><b>{check.check}</b><span className={check.status === 'PASS' ? 'good' : 'muted'}>{check.status}</span><small>{check.detail}</small></div>)}
          {path && <button className="secondary" disabled={connecting || !!busy} onClick={() => void connect(true)}><RefreshCw size={15} /> Reconnect engine</button>}
        </section>}
      </main>

      <aside className="inspector" aria-label="Task context">
        <div className="inspector-title"><ListChecks size={18} /><h2>Task progress</h2></div>
        <div className="progress-card">
          <div className="progress-heading"><span className="status-dot" /><b>{taskState ? display(taskState) : 'Ready'}</b></div>
          <p>{objective || 'Start a session to see its plan and tool progress.'}</p>
          {activities.filter(entry => entry.type === 'state').slice(-8).map(entry => <div className="progress-step" key={entry.sequence}><i />{display(entry.data.state ?? '')}</div>)}
        </div>
        <div className="inspector-title compact"><ShieldCheck size={17} /><h2>Permissions</h2></div>
        <ul className="gates">
          <li><span>Workspace reads</span><b className={connected ? 'good' : ''}>{connected ? 'Allowed' : 'Offline'}</b></li>
          <li><span>Workspace writes</span><b>Gated</b></li>
          <li><span>Terminal commands</span><b>Gated</b></li>
          <li><span>Live inference</span><b>Gated</b></li>
        </ul>
        <div className="inspector-title compact"><Layers3 size={17} /><h2>Inference</h2></div>
        <div className="progress-card inference"><b>{route || (session?.inference === 'qualified' ? 'Qualified CLI history' : 'Deterministic mock')}</b><small>{session?.inference === 'qualified' ? 'Resume through the CLI' : 'Local mock · no provider calls'}</small></div>
        <button className="security-link" onClick={() => setPanel('Security')}><CircleHelp size={15} /> View security and diagnostics</button>
      </aside>
    </div>
    <footer className="statusbar"><span><i className={connected ? 'online' : ''} /> {connected ? 'Local engine' : 'Disconnected'}</span><span><ShieldCheck size={13} /> Read-only</span><span className="status-right">NexCode AI</span></footer>
  </div>
}
