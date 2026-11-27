// Panel tests: the worker is stubbed with `requests`, so each test picks the answer it needs.
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panel from './panel'
import type { AgentTarget, SendInput, SessionsAnswer } from './protocol'
import { context, ME, P1_ID, promptRow, rows, summaryRow } from './fixtures'

let view: TestPanel | undefined
afterEach(async () => {
  await view?.unmount()
  view = undefined
})

const claude: AgentTarget = { terminalId: 't-claude', title: 'Claude', kind: 'claude', shareCommand: '/fml share' }
const codex: AgentTarget = { terminalId: 't-codex', title: 'Codex', kind: 'codex', shareCommand: '$fml share' }
const gemini: AgentTarget = { terminalId: 't-gem', title: 'Gemini', kind: 'gemini', shareCommand: null }

// The worker marks nothing as yours when it does not know who you are.
const okAnswer = (me: string | null = ME, sessions = rows): SessionsAnswer => ({
  state: 'ok',
  repo: 'acme/app',
  me,
  sessions: me === null ? sessions.map((row) => ({ ...row, mine: false })) : sessions
})

function setupHost(answer: SessionsAnswer, agents: AgentTarget[] = [claude], sent: SendInput[] = []) {
  return mockHost({
    results: { 'workspace.readContext': context },
    requests: {
      'fml.sessions': () => answer,
      'fml.agents': () => ({ agents }),
      'fml.me': () => ({ me: null }),
      'fml.send': (input: SendInput) => {
        sent.push(input)
        return { accepted: true, text: '' }
      }
    }
  })
}

test('shows sessions and continues from one in the only agent', async () => {
  const sent: SendInput[] = []
  view = await mount(panel, { host: setupHost(okAnswer(), [claude], sent) })
  assert.ok(view.find({ text: 'acme/app' }))
  assert.ok(view.find({ text: /Types into Claude/ }))
  await view.press(view.findAll({ text: 'Type context prompt' })[0])
  assert.deepEqual(sent, [{ terminalId: 't-claude', action: 'continue', sessionId: P1_ID }])
  assert.ok(view.find({ text: /Press Enter in Claude to send/ }))
  await view.press({ text: 'Type share command' })
  assert.deepEqual(sent[1], { terminalId: 't-claude', action: 'share' })
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('several agents need a pick first', async () => {
  const sent: SendInput[] = []
  view = await mount(panel, { host: setupHost(okAnswer(), [claude, codex, gemini], sent) })
  const handOff = view.find({ text: 'Type share command' })
  assert.equal((handOff as { props?: { disabled?: boolean } } | null)?.props?.disabled, true)
  await view.select({ label: 'Agent terminal' }, 't-codex')
  await view.press({ text: 'Type share command' })
  assert.deepEqual(sent, [{ terminalId: 't-codex', action: 'share' }])
  await view.select({ label: 'Agent terminal' }, 't-gem')
  const disabledAgain = view.find({ text: 'Type share command' }) as { props?: { disabled?: boolean } } | null
  assert.equal(disabledAgain?.props?.disabled, true)
  assert.deepEqual(view.errors, [])
})

test('a row shows the summary, where it ran, who and when, and the agent', async () => {
  view = await mount(panel, { host: setupHost(okAnswer(ME, [summaryRow])) })
  assert.ok(view.find({ text: summaryRow.title ?? '' }))
  assert.ok(view.find({ text: 'app-pagination · hubot/sessions-pagination' }))
  assert.ok(view.find({ text: /hubot/ }))
  assert.ok(view.find({ text: 'codex · gpt-5-codex' }))
  assert.equal(view.find({ text: /\d in\b/ }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
})

test('without a summary the row falls back to the first prompt and the folder alone', async () => {
  view = await mount(panel, { host: setupHost(okAnswer(null, [promptRow])) })
  assert.ok(view.find({ text: 'Fix the flaky login test in the auth suite' }))
  assert.ok(view.find({ text: 'app' }))
  assert.ok(view.find({ text: 'claude · claude-opus-4' }))
  assert.deepEqual(view.errors, [])
})

test('your own sessions say You; teammates show their username', async () => {
  view = await mount(panel, { host: setupHost(okAnswer()) })
  assert.ok(view.find({ text: /^You · / }))
  assert.equal(view.find({ text: /octocat/ }), null)
  assert.ok(view.find({ text: /^hubot · / }))
})

test('Teammates hides your sessions and is remembered', async () => {
  view = await mount(panel, { host: setupHost(okAnswer()) })
  assert.equal(view.valueOf({ label: 'Show sessions from' }), 'everyone')
  assert.equal(view.findAll({ text: 'Type context prompt' }).length, 2)
  await view.select({ label: 'Show sessions from' }, 'teammates')
  assert.equal(view.findAll({ text: 'Type context prompt' }).length, 1)
  assert.equal(view.find({ text: /^You · / }), null)
  assert.equal(view.persisted.plugin.audience, 'teammates')
  assert.deepEqual(view.refusals, [])
})

test('Teammates with only your own sessions says none among the latest 20', async () => {
  view = await mount(panel, { host: setupHost(okAnswer(ME, [promptRow])), persisted: { plugin: { audience: 'teammates' } } })
  assert.match(view.summary().join('\n'), /No teammate sessions/)
  const empty = view.find({ type: 'EmptyState' }) as { props?: { description?: string } } | null
  assert.match(empty?.props?.description ?? '', /latest sessions \(up to 20\) are all yours/)
})

test('the filter is hidden when gh cannot say who you are', async () => {
  view = await mount(panel, { host: setupHost(okAnswer(null)), persisted: { plugin: { audience: 'teammates' } } })
  assert.equal(view.find({ label: 'Show sessions from' }), null)
  assert.equal(view.findAll({ text: 'Type context prompt' }).length, 2)
  assert.equal(view.find({ text: /^You · / }), null)
})

test('a gh answer that lands after the list relabels the rows without asking FML again', async () => {
  let sessionCalls = 0
  let meCalls = 0
  const h = mockHost({
    results: { 'workspace.readContext': context },
    requests: {
      'fml.sessions': () => {
        sessionCalls++
        return okAnswer(null)
      },
      'fml.me': () => {
        meCalls++
        return { me: ME }
      },
      'fml.agents': () => ({ agents: [claude] }),
      'fml.send': () => ({ accepted: true, text: '' })
    }
  })
  view = await mount(panel, { host: h, persisted: { plugin: { audience: 'teammates' } } })
  assert.equal(sessionCalls, 1)
  assert.equal(meCalls, 1)
  // The saved Teammates choice now applies: your row is hidden and the toggle shows.
  assert.equal(view.valueOf({ label: 'Show sessions from' }), 'teammates')
  assert.equal(view.findAll({ text: 'Type context prompt' }).length, 1)
  assert.ok(view.find({ text: /^hubot · / }))
  await view.select({ label: 'Show sessions from' }, 'everyone')
  assert.ok(view.find({ text: /^You · / }))
  assert.equal(view.find({ text: /octocat/ }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('the empty list names the repo and 7 days, and points to fml status and fml org <slug>', async () => {
  view = await mount(panel, { host: setupHost(okAnswer(ME, [])) })
  const empty = view.find({ type: 'EmptyState' }) as { props?: { description?: string } } | null
  const description = empty?.props?.description ?? ''
  assert.match(description, /acme\/app/)
  assert.match(description, /last 7 days/)
  assert.match(description, /run fml status to see the org in use/)
  assert.match(description, /fml org <slug> to change the saved org\./)
  assert.match(description, /fml org <slug>/)
  assert.ok(!description.includes('\u2014'))
  assert.ok(view.find({ text: 'Last 7 days' }))
})

test('switching workspace clears the old rows so none can be sent while the new list loads', async () => {
  const sent: SendInput[] = []
  let sessionCalls = 0
  // What the panel showed while the second workspace's list was still on its way.
  type Snapshot = { rows: number; oldRepo: boolean; summary: string }
  let whileLoading: Snapshot | null = null
  const h = mockHost({
    results: { 'workspace.readContext': context },
    requests: {
      'fml.sessions': () => {
        sessionCalls++
        if (sessionCalls === 1) return okAnswer()
        // The test kit waits for pending requests before an act resolves, so look at the panel
        // from inside the delayed answer, then answer.
        return new Promise<SessionsAnswer>((resolve) => {
          setTimeout(() => {
            whileLoading = {
              rows: view?.findAll({ text: 'Type context prompt' }).length ?? -1,
              oldRepo: view?.find({ text: 'acme/app' }) != null,
              summary: view?.summary().join('\n') ?? ''
            }
            resolve({ state: 'ok', repo: 'acme/other', me: ME, sessions: [] })
          }, 20)
        })
      },
      'fml.agents': () => ({ agents: [claude] }),
      'fml.send': (input: SendInput) => {
        sent.push(input)
        return { accepted: true, text: '' }
      }
    }
  })
  view = await mount(panel, { host: h })
  assert.equal(view.findAll({ text: 'Type context prompt' }).length, 2)
  await view.emit('workspace.changed', {
    context: { ...context, workspaceId: 'repo-2::/Users/dev/code/other', displayName: 'other' }
  })
  assert.equal(sessionCalls, 2)
  // Read through a cast: TypeScript cannot see that the request handler assigned it.
  const seen = whileLoading as Snapshot | null
  assert.deepEqual(seen && { rows: seen.rows, oldRepo: seen.oldRepo }, { rows: 0, oldRepo: false })
  assert.match(seen?.summary ?? '', /Loading sessions/)
  assert.ok(view.find({ text: 'acme/other' }))
  assert.deepEqual(sent, [])
  assert.deepEqual(view.errors, [])
})

test('an agent list that lands late does not replace a newer one', async () => {
  let agentCalls = 0
  const h = mockHost({
    results: { 'workspace.readContext': context },
    requests: {
      'fml.sessions': () => okAnswer(),
      'fml.agents': () => {
        agentCalls++
        if (agentCalls < 3) return { agents: [claude] }
        // The third load answers last, after the fourth, with the agents the panel had before.
        if (agentCalls === 3) {
          return new Promise<{ agents: AgentTarget[] }>((resolve) => setTimeout(() => resolve({ agents: [claude] }), 30))
        }
        return { agents: [codex] }
      },
      'fml.send': () => ({ accepted: true, text: '' })
    }
  })
  view = await mount(panel, { host: h })
  // Whatever loads the mount made, the next one is the slow one.
  agentCalls = 2
  const status = { workspaceId: null, paneKey: 'p', state: 'working' as const, receivedAt: 0 }
  await Promise.all([view.emit('agent.status.changed', status), view.emit('agent.status.changed', status)])
  assert.equal(agentCalls, 4)
  assert.ok(view.find({ text: /Types into Codex/ }))
  assert.equal(view.find({ text: /Types into Claude/ }), null)
})

const states: [string, SessionsAnswer, RegExp][] = [
  ['empty', okAnswer(ME, []), /No sessions/],
  ['no workspace', { state: 'no-workspace' }, /No workspace selected/],
  ['remote', { state: 'remote', workspaceName: 'app' }, /Local workspaces only/],
  ['no repo', { state: 'no-repo', workspaceName: 'app' }, /No usable origin remote/],
  ['missing', { state: 'not-set-up', reason: 'missing', repo: 'acme/app' }, /FML CLI not found/],
  ['login', { state: 'not-set-up', reason: 'login', repo: 'acme/app' }, /Not signed in to FML/],
  ['error', { state: 'error', message: 'fetch failed', repo: 'acme/app' }, /Couldn’t load sessions/]
]

for (const [name, answer, expected] of states) {
  test(`state: ${name}`, async () => {
    view = await mount(panel, { host: setupHost(answer) })
    assert.match(view.summary().join('\n'), expected)
    // Hand-off needs a working FML login, so it shows only once the list loaded.
    if (answer.state !== 'ok') assert.equal(view.find({ text: 'Type share command' }), null)
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.refusals, [])
  })
}
