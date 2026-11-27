// `orca plugin check` renders the panel once per scenario. Each stubs the worker's answers with
// `requests`, so check never starts git or fml.
import { defineCheck } from 'orca/testing'
import type { AgentTarget, SessionsAnswer } from './protocol'
import { context, ME, promptRow, rows, summaryRow } from './fixtures'

const claude: AgentTarget = { terminalId: 't-claude', title: 'Claude', kind: 'claude', shareCommand: '/fml share' }
const codex: AgentTarget = { terminalId: 't-codex', title: 'Codex', kind: 'codex', shareCommand: '$fml share' }

// The worker marks nothing as yours when it does not know who you are.
const ok = (me: string | null, sessions = rows): SessionsAnswer => ({
  state: 'ok',
  repo: 'acme/app',
  me,
  sessions: me === null ? sessions.map((row) => ({ ...row, mine: false })) : sessions
})

function scenario(answer: SessionsAnswer, agents: AgentTarget[] = [claude], audience?: 'everyone' | 'teammates') {
  return {
    persisted: audience ? { plugin: { audience } } : undefined,
    results: { 'workspace.readContext': context },
    requests: {
      'fml.sessions': () => answer,
      'fml.agents': () => ({ agents }),
      'fml.me': () => ({ me: null }),
      'fml.send': () => ({ accepted: true, text: '' })
    }
  }
}

export default defineCheck({
  /** Your session and a teammate's, with the Everyone/Teammates toggle. */
  list: scenario(ok(ME)),
  listPicker: scenario(ok(ME), [claude, codex]),
  listNoAgent: scenario(ok(ME), []),
  withSummary: scenario(ok(ME, [summaryRow])),
  withoutSummary: scenario(ok(null, [promptRow])),
  /** gh could not say who you are: no "You" label and no toggle. */
  unknownUser: scenario(ok(null)),
  teammates: scenario(ok(ME), [claude], 'teammates'),
  teammatesEmpty: scenario(ok(ME, [promptRow]), [claude], 'teammates'),
  empty: scenario(ok(ME, [])),
  notSetUp: scenario({ state: 'not-set-up', reason: 'missing', repo: 'acme/app' }),
  notLoggedIn: scenario({ state: 'not-set-up', reason: 'login', repo: 'acme/app' }),
  error: scenario({ state: 'error', message: 'fetch failed', repo: 'acme/app' }),
  noWorkspace: scenario({ state: 'no-workspace' }),
  remote: scenario({ state: 'remote', workspaceName: 'app' }),
  noRepo: scenario({ state: 'no-repo', workspaceName: 'app' })
})
