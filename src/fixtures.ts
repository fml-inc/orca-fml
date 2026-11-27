// Shared test data for worker tests, panel tests and check scenarios.
import type { SessionRow } from './protocol'

export const WORKSPACE_ID = 'repo-1::/Users/dev/code/app'

export const context = {
  workspaceId: WORKSPACE_ID,
  branch: 'main',
  displayName: 'app',
  terminals: [{ id: 't-claude', title: 'Claude' }]
}

export function workspaceList(hostId: string | null = 'local') {
  return {
    workspaces: [
      { id: WORKSPACE_ID, kind: 'worktree' as const, name: 'app', path: '/Users/dev/code/app', branch: 'main', hostId }
    ],
    truncated: false
  }
}

export const P1_ID = 'p1.eyJ2IjoxLCJrIjoic2Vzc2lvbiIsImEiOiJhY3RvciIsImUiOiJzZXNzLTEifQ'

export function cliSession(overrides: Record<string, unknown> = {}) {
  return {
    sessionId: P1_ID,
    githubUsername: 'octocat',
    repositories: ['acme/app'],
    orgNames: ['acme'],
    cwd: '/Users/octocat/app',
    startedAt: 'Nov 26, 2026, 7:45 AM UTC',
    endedAt: null,
    permissionMode: 'default',
    eventCount: 40,
    eventTypeCounts: {},
    firstPrompt: 'Fix the flaky login test in   the auth suite',
    target: 'claude',
    model: 'claude-opus-4',
    turnCount: 12,
    totalInputTokens: 12_345,
    totalOutputTokens: 4_200,
    totalCacheReadTokens: null,
    totalCacheCreationTokens: null,
    totalReasoningTokens: null,
    ...overrides
  }
}

export function cliOutput(sessions: unknown[]) {
  return JSON.stringify({
    success: true,
    message: `Found ${sessions.length} session(s).`,
    data: { sessions, totalCount: sessions.length }
  })
}

/** The signed-in user in fixtures; rows by `octocat` are theirs. */
export const ME = 'octocat'

/** A teammate's session with an FML summary and a branch. */
export const summaryRow: SessionRow = {
  id: 'p1.eyJ2IjoxLCJrIjoic2Vzc2lvbiIsImEiOiJhY3RvciIsImUiOiJzZXNzLTIifQ',
  canContinue: true,
  person: 'hubot',
  mine: false,
  agent: 'codex',
  model: 'gpt-5-codex',
  title: 'Added cursor pagination to the sessions endpoint and taught the client to fetch the next page',
  titleIsSummary: true,
  folder: 'app-pagination',
  branch: 'hubot/sessions-pagination',
  startedAt: Date.UTC(2026, 10, 25, 18, 10),
  startedText: 'Nov 25, 2026, 6:10 PM UTC'
}

/** Your own session from a backend that has no summary or branch yet. */
export const promptRow: SessionRow = {
  id: P1_ID,
  canContinue: true,
  person: 'octocat',
  mine: true,
  agent: 'claude',
  model: 'claude-opus-4',
  title: 'Fix the flaky login test in the auth suite',
  titleIsSummary: false,
  folder: 'app',
  branch: null,
  startedAt: Date.UTC(2026, 10, 26, 7, 45),
  startedText: 'Nov 26, 2026, 7:45 AM UTC'
}

export const rows: SessionRow[] = [promptRow, summaryRow]

export const agentsTwo = {
  agents: [
    { terminalId: 't-claude', title: 'Claude', agent: 'claude', state: 'waiting' as const, stateStartedAt: 0 },
    { terminalId: 't-codex', title: 'Codex', agent: 'codex', state: 'working' as const, stateStartedAt: 0 },
    { terminalId: 't-gem', title: 'Gemini', agent: 'gemini', state: 'done' as const, stateStartedAt: 0 }
  ]
}

export const agentsOne = { agents: [agentsTwo.agents[0]] }
