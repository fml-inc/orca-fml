// Runs src/worker.ts's activate(orca) over a mock host. git and fml are never started: every
// test installs a fake runner on globalThis.__FML_RUN__, which src/run.ts uses when present.
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import type { RunResult, Runner } from './run'
import { agentsOne, agentsTwo, cliOutput, cliSession, context, P1_ID, workspaceList, WORKSPACE_ID } from './fixtures'

type Call = { command: string; args: string[]; cwd?: string; timeoutMs?: number; avoidDirs?: string[] }
const g = globalThis as { __FML_RUN__?: Runner }

/** `gh` as on a machine where it is not installed, unless a test says otherwise. */
const GH_MISSING: Partial<RunResult> = { code: null, failure: 'missing' }
const GH_SIGNED_OUT: Partial<RunResult> = {
  code: 4,
  stderr: 'To get started with GitHub CLI, please run:  gh auth login\n'
}

type Answer = Partial<RunResult> | (() => Partial<RunResult> | Promise<Partial<RunResult>>)

function fakeRun(answers: { git?: Answer; fml?: Answer; gh?: Answer }): Call[] {
  const calls: Call[] = []
  g.__FML_RUN__ = async (command, args, options) => {
    calls.push({ command, args, cwd: options?.cwd, timeoutMs: options?.timeoutMs, avoidDirs: options?.avoidDirs })
    const a = command === 'git' ? answers.git : command === 'gh' ? (answers.gh ?? GH_MISSING) : answers.fml
    const value = typeof a === 'function' ? await a() : a
    return { code: 0, stdout: '', stderr: '', ...value }
  }
  return calls
}

const listCalls = (calls: Call[]) => calls.filter((c) => c.command === 'fml' && c.args[2] === 'list-engineering-sessions')
const ghCalls = (calls: Call[]) => calls.filter((c) => c.command === 'gh')

afterEach(() => {
  delete g.__FML_RUN__
  main.resetCurrentUser()
})

function host(results: Record<string, unknown> = {}) {
  return mockHost({
    results: {
      'workspace.readContext': context,
      'workspace.list': workspaceList(),
      'agents.list': agentsTwo,
      'terminal.sendText': { accepted: true },
      ...results
    }
  })
}

const GIT_OK = { stdout: 'git@github.com:acme/app.git\n' }

test('lists sessions for the focused repository with one CLI call', async () => {
  const calls = fakeRun({
    git: GIT_OK,
    fml: { stdout: cliOutput([cliSession(), cliSession({ sessionId: 'raw-uuid', firstPrompt: null, cwd: null })]) }
  })
  const worker = await mountWorker(main, { host: host() })
  const answer = await worker.request('fml.sessions', {})
  assert.equal(answer.state, 'ok')
  if (answer.state !== 'ok') return
  assert.equal(answer.repo, 'acme/app')
  assert.equal(answer.sessions.length, 2)
  const [first, second] = answer.sessions
  assert.equal(first.id, P1_ID)
  assert.equal(first.canContinue, true)
  assert.equal(first.person, 'octocat')
  assert.equal(first.agent, 'claude')
  assert.equal(first.model, 'claude-opus-4')
  assert.equal(first.title, 'Fix the flaky login test in the auth suite')
  assert.equal(first.titleIsSummary, false)
  assert.equal(first.folder, 'app')
  assert.equal(first.branch, null)
  assert.equal(first.mine, false)
  assert.equal(first.startedAt, Date.UTC(2026, 10, 26, 7, 45))
  assert.equal(second.canContinue, false)
  assert.equal(second.title, null)
  assert.equal(second.folder, null)
  assert.equal(answer.me, null)

  const fmlCalls = listCalls(calls)
  assert.equal(fmlCalls.length, 1)
  assert.deepEqual(fmlCalls[0].args.slice(0, 4), ['tools', 'call', 'list-engineering-sessions', '--args'])
  assert.deepEqual(JSON.parse(fmlCalls[0].args[4]), { scope: 'repo', repository: 'acme/app', timeRange: '7d', limit: 20 })
  assert.equal(fmlCalls[0].cwd, '/Users/dev/code/app')
  assert.deepEqual(calls[0].args, ['-C', '/Users/dev/code/app', 'remote', 'get-url', 'origin'])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('uses the workspace id the panel passes', async () => {
  fakeRun({ git: GIT_OK, fml: { stdout: cliOutput([]) } })
  const h = host({ 'workspace.readContext': null })
  const worker = await mountWorker(main, { host: h })
  const answer = await worker.request('fml.sessions', { workspaceId: WORKSPACE_ID })
  assert.deepEqual(answer, { state: 'ok', repo: 'acme/app', me: null, sessions: [] })
  assert.equal(h.callsOf('workspace.readContext').length, 0)
  await worker.deactivate()
})

test('an unknown workspace id that is not the focused one shows no workspace', async () => {
  const calls = fakeRun({ git: GIT_OK, fml: { stdout: cliOutput([]) } })
  const worker = await mountWorker(main, { host: host() })
  assert.deepEqual(await worker.request('fml.sessions', { workspaceId: 'gone::/old/path' }), { state: 'no-workspace' })
  assert.equal(calls.length, 0)
  await worker.deactivate()
})

test('a focused workspace missing from a cut-short list shows no workspace, even when another matches its name and branch', async () => {
  const calls = fakeRun({ git: GIT_OK, fml: { stdout: cliOutput([]) } })
  const focusedB = { ...context, workspaceId: 'repo-2::/Users/dev/code/app-b' }
  const listWithOnlyA = { ...workspaceList(), truncated: true }
  const worker = await mountWorker(main, {
    host: host({ 'workspace.readContext': focusedB, 'workspace.list': listWithOnlyA })
  })
  assert.deepEqual(await worker.request('fml.sessions', {}), { state: 'no-workspace' })
  assert.deepEqual(await worker.request('fml.sessions', { workspaceId: focusedB.workspaceId }), { state: 'no-workspace' })
  assert.equal(calls.length, 0)
  await worker.deactivate()
})

test('git, fml and gh are found outside every listed local workspace folder', async () => {
  const other = { id: 'repo-2::/Users/dev/code/other', kind: 'worktree' as const, name: 'other', path: '/Users/dev/code/other', branch: 'main', hostId: 'local' }
  const remote = { ...other, id: 'ssh-1::/srv/app', path: '/srv/app', hostId: 'ssh:devbox' }
  const list = { workspaces: [...workspaceList().workspaces, other, remote], truncated: false }
  const calls = fakeRun({ git: GIT_OK, fml: { stdout: cliOutput([]) }, gh: { stdout: 'octocat\n' } })
  const worker = await mountWorker(main, { host: host({ 'workspace.list': list }) })
  await worker.request('fml.sessions', {})
  assert.deepEqual(
    calls.map((c) => c.command).sort(),
    ['fml', 'gh', 'git']
  )
  for (const call of calls) {
    assert.ok(call.avoidDirs?.includes('/Users/dev/code/app'), call.command)
    assert.ok(call.avoidDirs?.includes('/Users/dev/code/other'), call.command)
    assert.ok(!call.avoidDirs?.includes('/srv/app'), call.command)
  }
  await worker.deactivate()
})

test('uses the summary and branch when FML has them', async () => {
  const long = 'word '.repeat(60)
  fakeRun({
    git: GIT_OK,
    fml: {
      stdout: cliOutput([
        cliSession({ summary: 'Fixed the flaky login test', branch: 'octocat/login-flake', cwd: '/Users/octocat/wt/login-flake/' }),
        cliSession({ sessionId: 'raw-2', summary: '   ', branch: '' }),
        cliSession({ sessionId: 'raw-3', summary: long })
      ])
    }
  })
  const worker = await mountWorker(main, { host: host() })
  const answer = await worker.request('fml.sessions', {})
  assert.equal(answer.state, 'ok')
  if (answer.state !== 'ok') return
  const [withSummary, blankSummary, longSummary] = answer.sessions
  assert.equal(withSummary.title, 'Fixed the flaky login test')
  assert.equal(withSummary.titleIsSummary, true)
  assert.equal(withSummary.branch, 'octocat/login-flake')
  assert.equal(withSummary.folder, 'login-flake')
  assert.equal(blankSummary.title, 'Fix the flaky login test in the auth suite')
  assert.equal(blankSummary.titleIsSummary, false)
  assert.equal(blankSummary.branch, null)
  assert.equal(longSummary.title?.length, 120)
  await worker.deactivate()
})

test('gh signed in: marks your own sessions and asks only once', async () => {
  const calls = fakeRun({
    git: GIT_OK,
    fml: { stdout: cliOutput([cliSession(), cliSession({ sessionId: 'raw-2', githubUsername: 'hubot' })]) },
    gh: { stdout: 'OctoCat\n' }
  })
  const worker = await mountWorker(main, { host: host() })
  const answer = await worker.request('fml.sessions', {})
  assert.equal(answer.state, 'ok')
  if (answer.state !== 'ok') return
  assert.equal(answer.me, 'OctoCat')
  assert.deepEqual(
    answer.sessions.map((s) => s.mine),
    [true, false]
  )
  await worker.request('fml.sessions', {})
  assert.equal(ghCalls(calls).length, 1)
  assert.deepEqual(ghCalls(calls)[0].args, ['api', 'user', '--jq', '.login'])
  assert.equal(listCalls(calls).length, 2)
  await worker.deactivate()
})

test('gh missing: nothing is marked yours and gh is not asked again', async () => {
  const calls = fakeRun({ git: GIT_OK, fml: { stdout: cliOutput([cliSession()]) } })
  const worker = await mountWorker(main, { host: host() })
  const answer = await worker.request('fml.sessions', {})
  assert.equal(answer.state, 'ok')
  if (answer.state !== 'ok') return
  assert.equal(answer.me, null)
  assert.equal(answer.sessions[0].mine, false)
  await worker.request('fml.sessions', {})
  assert.equal(ghCalls(calls).length, 1)
  await worker.deactivate()
})

test('gh signed out: nothing is marked yours, the list still loads, and gh is asked again next time', async () => {
  const calls = fakeRun({ git: GIT_OK, fml: { stdout: cliOutput([cliSession()]) }, gh: GH_SIGNED_OUT })
  const worker = await mountWorker(main, { host: host() })
  const answer = await worker.request('fml.sessions', {})
  assert.equal(answer.state, 'ok')
  if (answer.state !== 'ok') return
  assert.equal(answer.me, null)
  assert.equal(answer.sessions[0].mine, false)
  await worker.request('fml.sessions', {})
  assert.equal(ghCalls(calls).length, 2)
  await worker.deactivate()
})

test('a gh failure that may pass is retried and never blocks the list', async () => {
  const calls = fakeRun({ git: GIT_OK, fml: { stdout: cliOutput([cliSession()]) }, gh: { code: null, failure: 'timeout' } })
  const worker = await mountWorker(main, { host: host() })
  const answer = await worker.request('fml.sessions', {})
  assert.equal(answer.state, 'ok')
  await worker.request('fml.sessions', {})
  assert.equal(ghCalls(calls).length, 2)
  await worker.deactivate()
})

test('gh is asked again after 5 minutes, so an account switch shows up', async () => {
  let clock = 1_000_000
  main.setClock(() => clock)
  let login = 'octocat'
  const calls = fakeRun({ git: GIT_OK, fml: { stdout: cliOutput([cliSession()]) }, gh: () => ({ stdout: `${login}\n` }) })
  const worker = await mountWorker(main, { host: host() })
  const first = await worker.request('fml.sessions', {})
  assert.equal(first.state === 'ok' && first.me, 'octocat')
  login = 'hubot'
  clock += 4 * 60_000
  const cached = await worker.request('fml.sessions', {})
  assert.equal(cached.state === 'ok' && cached.me, 'octocat')
  assert.equal(ghCalls(calls).length, 1)
  clock += 2 * 60_000
  const fresh = await worker.request('fml.sessions', {})
  assert.equal(fresh.state === 'ok' && fresh.me, 'hubot')
  assert.equal(fresh.state === 'ok' && fresh.sessions[0].mine, false)
  assert.equal(ghCalls(calls).length, 2)
  await worker.deactivate()
})

test('signing out of gh after a successful lookup clears the cached user', async () => {
  let clock = 1_000_000
  main.setClock(() => clock)
  let gh: Partial<RunResult> = { stdout: 'octocat\n' }
  const calls = fakeRun({ git: GIT_OK, fml: { stdout: cliOutput([cliSession()]) }, gh: () => gh })
  const worker = await mountWorker(main, { host: host() })
  const first = await worker.request('fml.sessions', {})
  assert.equal(first.state === 'ok' && first.me, 'octocat')
  gh = GH_SIGNED_OUT
  clock += 6 * 60_000
  const signedOut = await worker.request('fml.sessions', {})
  assert.equal(signedOut.state === 'ok' && signedOut.me, null)
  assert.equal(signedOut.state === 'ok' && signedOut.sessions[0].mine, false)
  const again = await worker.request('fml.sessions', {})
  assert.equal(again.state === 'ok' && again.me, null)
  assert.equal(ghCalls(calls).length, 3)
  await worker.deactivate()
})

test('a gh that never answers does not hold up the list, and gets a 3 second limit', async () => {
  const calls = fakeRun({ git: GIT_OK, fml: { stdout: cliOutput([cliSession()]) }, gh: () => new Promise(() => {}) })
  const worker = await mountWorker(main, { host: host() })
  const answer = await worker.request('fml.sessions', {})
  assert.equal(answer.state, 'ok')
  if (answer.state !== 'ok') return
  assert.equal(answer.me, null)
  assert.equal(answer.sessions.length, 1)
  assert.equal(ghCalls(calls)[0].timeoutMs, 3_000)
  // The pending gh call is shared, not started again on every refresh.
  await worker.request('fml.sessions', {})
  assert.equal(ghCalls(calls).length, 1)
  await worker.deactivate()
})

test('a gh answer that lands after the list is given to the panel without another FML request', async () => {
  let answerGh: (value: Partial<RunResult>) => void = () => {}
  const calls = fakeRun({
    git: GIT_OK,
    fml: { stdout: cliOutput([cliSession(), cliSession({ sessionId: 'raw-2', githubUsername: 'hubot' })]) },
    gh: () => new Promise<Partial<RunResult>>((resolve) => (answerGh = resolve))
  })
  const worker = await mountWorker(main, { host: host() })
  const first = await worker.request('fml.sessions', {})
  assert.equal(first.state === 'ok' && first.me, null)
  const late = worker.request('fml.me')
  answerGh({ stdout: 'octocat\n' })
  assert.deepEqual(await late, { me: 'octocat' })
  // Cached now, so asking again neither waits nor runs gh.
  assert.deepEqual(await worker.request('fml.me'), { me: 'octocat' })
  assert.equal(listCalls(calls).length, 1)
  assert.equal(ghCalls(calls).length, 1)
  await worker.deactivate()
})

test('fml.me never starts gh', async () => {
  const calls = fakeRun({})
  const worker = await mountWorker(main, { host: host() })
  assert.deepEqual(await worker.request('fml.me'), { me: null })
  assert.equal(calls.length, 0)
  await worker.deactivate()
})

test('parseLogin accepts a GitHub username and nothing else', () => {
  assert.equal(main.parseLogin('octocat\n'), 'octocat')
  assert.equal(main.parseLogin('  my-name-2 '), 'my-name-2')
  assert.equal(main.parseLogin('jane_acme\n'), 'jane_acme')
  assert.equal(main.parseLogin('a-very-long-enterprise-handle-name_somecompanyshortcode'), 'a-very-long-enterprise-handle-name_somecompanyshortcode')
  assert.equal(main.parseLogin('_jane'), null)
  assert.equal(main.parseLogin('jane_'), null)
  assert.equal(main.parseLogin(''), null)
  assert.equal(main.parseLogin('-bad'), null)
  assert.equal(main.parseLogin('two words'), null)
  assert.equal(main.parseLogin('{"login":"x"}'), null)
})

test('no focused workspace', async () => {
  const calls = fakeRun({})
  const worker = await mountWorker(main, { host: host({ 'workspace.readContext': null }) })
  assert.deepEqual(await worker.request('fml.sessions', {}), { state: 'no-workspace' })
  assert.equal(calls.length, 0)
  await worker.deactivate()
})

test('remote workspace is not run locally', async () => {
  const calls = fakeRun({})
  const worker = await mountWorker(main, { host: host({ 'workspace.list': workspaceList('ssh:devbox') }) })
  assert.deepEqual(await worker.request('fml.sessions', {}), { state: 'remote', workspaceName: 'app' })
  assert.equal(calls.length, 0)
  await worker.deactivate()
})

test('workspace without an origin remote', async () => {
  fakeRun({ git: { code: 2, stderr: "error: No such remote 'origin'" } })
  const worker = await mountWorker(main, { host: host() })
  assert.deepEqual(await worker.request('fml.sessions', {}), { state: 'no-repo', workspaceName: 'app' })
  await worker.deactivate()
})

test('git missing, timed out or outside a repository gives an accurate message, not the origin remote advice', async () => {
  const cases: [Partial<RunResult>, string][] = [
    [{ code: null, failure: 'missing' }, 'Git not found. Install Git or check Orca’s PATH.'],
    [{ code: null, failure: 'timeout' }, 'Git timed out after 15 seconds. Refresh to try again.'],
    [{ code: 128, stderr: 'fatal: not a git repository (or any of the parent directories): .git\n' }, 'This folder isn’t a Git repo. Select a workspace that has one.']
  ]
  for (const [git, message] of cases) {
    const calls = fakeRun({ git, fml: { stdout: cliOutput([]) } })
    const worker = await mountWorker(main, { host: host() })
    assert.deepEqual(await worker.request('fml.sessions', {}), { state: 'error', message, repo: null })
    assert.equal(listCalls(calls).length, 0)
    await worker.deactivate()
  }
})

test('a non-GitHub origin still says to set the origin remote', async () => {
  fakeRun({ git: { stdout: 'git@gitlab.com:acme/app.git\n' } })
  const worker = await mountWorker(main, { host: host() })
  assert.deepEqual(await worker.request('fml.sessions', {}), { state: 'no-repo', workspaceName: 'app' })
  await worker.deactivate()
})

test('fml missing from PATH', async () => {
  fakeRun({ git: GIT_OK, fml: { code: null, failure: 'missing' } })
  const worker = await mountWorker(main, { host: host() })
  assert.deepEqual(await worker.request('fml.sessions', {}), { state: 'not-set-up', reason: 'missing', repo: 'acme/app' })
  await worker.deactivate()
})

test('fml not logged in', async () => {
  fakeRun({ git: GIT_OK, fml: { code: 1, stderr: 'Not authenticated. Run `fml login`.\n' } })
  const worker = await mountWorker(main, { host: host() })
  assert.deepEqual(await worker.request('fml.sessions', {}), { state: 'not-set-up', reason: 'login', repo: 'acme/app' })
  await worker.deactivate()
})

test('fml unreachable', async () => {
  fakeRun({ git: GIT_OK, fml: { code: 1, stderr: 'fetch failed\n' } })
  const worker = await mountWorker(main, { host: host() })
  assert.deepEqual(await worker.request('fml.sessions', {}), { state: 'error', message: 'fetch failed', repo: 'acme/app' })
  await worker.deactivate()
})

test('fml timeout and a tool failure', async () => {
  fakeRun({ git: GIT_OK, fml: { code: null, failure: 'timeout' } })
  let worker = await mountWorker(main, { host: host() })
  const timedOut = await worker.request('fml.sessions', {})
  assert.equal(timedOut.state, 'error')
  await worker.deactivate()

  fakeRun({ git: GIT_OK, fml: { stdout: JSON.stringify({ success: false, error: 'No organization context available.' }) } })
  worker = await mountWorker(main, { host: host() })
  assert.deepEqual(await worker.request('fml.sessions', {}), {
    state: 'error',
    message: 'No organization context available.',
    repo: 'acme/app'
  })
  await worker.deactivate()
})

test('lists agent terminals with their share command', async () => {
  const worker = await mountWorker(main, { host: host() })
  assert.deepEqual(await worker.request('fml.agents'), {
    agents: [
      { terminalId: 't-claude', title: 'Claude', kind: 'claude', shareCommand: '/fml share' },
      { terminalId: 't-codex', title: 'Codex', kind: 'codex', shareCommand: '$fml share' },
      { terminalId: 't-gem', title: 'Gemini', kind: 'gemini', shareCommand: null }
    ]
  })
  await worker.deactivate()
})

test('types the continue line without pressing Enter', async () => {
  const h = host({ 'agents.list': agentsOne })
  const worker = await mountWorker(main, { host: h })
  const result = await worker.request('fml.send', { terminalId: 't-claude', action: 'continue', sessionId: P1_ID })
  assert.deepEqual(result, { accepted: true, text: `Use FML to read session ${P1_ID} for context.` })
  assert.deepEqual(h.callsOf('terminal.sendText'), [
    { terminalId: 't-claude', text: `Use FML to read session ${P1_ID} for context.`, enter: false }
  ])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('types the share command for Claude and Codex only', async () => {
  const h = host()
  const worker = await mountWorker(main, { host: h })
  await worker.request('fml.send', { terminalId: 't-claude', action: 'share' })
  await worker.request('fml.send', { terminalId: 't-codex', action: 'share' })
  await assert.rejects(worker.request('fml.send', { terminalId: 't-gem', action: 'share' }))
  assert.deepEqual(
    h.callsOf('terminal.sendText'),
    [
      { terminalId: 't-claude', text: '/fml share', enter: false },
      { terminalId: 't-codex', text: '$fml share', enter: false }
    ]
  )
  await worker.deactivate()
})

test('refuses terminals outside the workspace and non-cloud ids', async () => {
  const h = host()
  const worker = await mountWorker(main, { host: h })
  await assert.rejects(worker.request('fml.send', { terminalId: 'elsewhere', action: 'share' }))
  await assert.rejects(worker.request('fml.send', { terminalId: 't-claude', action: 'continue', sessionId: 'raw; rm -rf /' }))
  assert.equal(h.callsOf('terminal.sendText').length, 0)
  await worker.deactivate()
})
