// The plugin's worker. It finds the focused workspace's GitHub repository, asks the local FML
// CLI for recent sessions there, and types hand-off lines into an agent terminal.
import type { OrcaWorkerApi } from 'orca/worker'
import type { AgentTarget, SendInput, SessionRow, SessionsAnswer } from './protocol'
import {
  continueText,
  folderName,
  isAuthFailure,
  isCloudSessionId,
  isRemoteHost,
  parseStartedAt,
  previewText,
  repoFromRemote,
  sameUser,
  shareCommandFor
} from './repo'
import { run, type RunResult } from './run'

export const SESSION_LIMIT = 20
export const TIME_RANGE = '7d'

type Workspace = { id: string; name: string; path: string; branch: string | null; hostId: string | null }

/**
 * The workspace to load, found only by an id that Orca gave: the one the panel passes, or the
 * focused one. It must also appear in `workspace.list`, which is where its folder comes from. When
 * it does not (a stale id, or a long list Orca cut short), the panel shows no workspace rather than
 * guessing, so another repository's sessions can never be typed into this workspace's agent.
 * `folders` are the local workspace folders Orca listed; commands are never taken from them.
 */
async function findWorkspace(
  orca: OrcaWorkerApi,
  workspaceId?: string | null
): Promise<{ workspace: Workspace | null; folders: string[] }> {
  const { workspaces } = await orca.host.call('workspace.list')
  const folders = workspaces.filter((w) => !isRemoteHost(w.hostId)).map((w) => w.path)
  let id = workspaceId ?? null
  if (!id) {
    const context = await orca.host.call('workspace.readContext')
    id = context?.workspaceId ?? null
  }
  const workspace = id ? (workspaces.find((w) => w.id === id) ?? null) : null
  return { workspace, folders }
}

function firstLine(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return line.length > 200 ? `${line.slice(0, 199)}…` : line
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function toRow(raw: Record<string, unknown>, me: string | null = null): SessionRow | null {
  const id = str(raw.sessionId)
  if (!id) return null
  const person = str(raw.githubUsername)
  const summary = previewText(raw.summary)
  return {
    id,
    canContinue: isCloudSessionId(id),
    person,
    mine: sameUser(person, me),
    agent: str(raw.target),
    model: str(raw.model),
    title: summary ?? previewText(raw.firstPrompt),
    titleIsSummary: summary !== null,
    folder: folderName(raw.cwd),
    branch: str(raw.branch),
    startedAt: parseStartedAt(raw.startedAt),
    startedText: str(raw.startedAt)
  }
}

/** Reads the CLI's JSON: `{ success, data: { sessions } }`, or a bare `{ sessions }`. */
export function parseSessions(stdout: string, me: string | null = null): { sessions: SessionRow[] } | { error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return { error: 'FML returned invalid JSON.' }
  }
  if (!parsed || typeof parsed !== 'object') return { error: 'FML returned data in an unexpected format.' }
  const body = parsed as { success?: unknown; error?: unknown; data?: { sessions?: unknown }; sessions?: unknown }
  if (body.success === false) return { error: str(body.error) ?? 'FML reported an error without details.' }
  const list = body.data?.sessions ?? body.sessions
  if (!Array.isArray(list)) return { error: 'FML returned data in an unexpected format.' }
  const sessions = list
    .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object')
    .map((s) => toRow(s, me))
    .filter((s): s is SessionRow => s !== null)
  return { sessions }
}

/** How long a `gh` answer is trusted before `gh` is asked again, so an account switch shows up. */
export const USER_CACHE_MS = 5 * 60_000
/** `gh` only labels rows, so it gets less time than `fml`. */
export const GH_TIMEOUT_MS = 3_000

/**
 * The engineer's GitHub username from the GitHub CLI, kept for `USER_CACHE_MS`.
 * `login: null` means `gh` is not installed. Nothing is cached after a failure that may pass
 * (signed out, offline, timed out), so the next refresh asks again.
 */
let cachedUser: { login: string | null; at: number } | undefined
let pendingUser: Promise<string | null> | undefined
let now: () => number = () => Date.now()

/**
 * GitHub usernames are letters, digits and hyphens. Managed (enterprise) accounts add an
 * underscore and the company's short code, such as `jane_acme`, and can be longer than 39.
 */
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,98}[A-Za-z0-9])?$/

/** Reads the login that `gh api user --jq .login` prints, or null when it is not one. */
export function parseLogin(stdout: string): string | null {
  const login = stdout.trim()
  return GITHUB_LOGIN.test(login) ? login : null
}

/** Asks `gh` at most once at a time; not tied to one request, so a canceled refresh does not stop it. */
function currentUser(avoidDirs: string[]): Promise<string | null> {
  if (cachedUser && now() - cachedUser.at < USER_CACHE_MS) return Promise.resolve(cachedUser.login)
  if (pendingUser) return pendingUser
  const ask = (async () => {
    const result: RunResult = await run('gh', ['api', 'user', '--jq', '.login'], {
      timeoutMs: GH_TIMEOUT_MS,
      avoidDirs
    })
    const login = result.code === 0 ? parseLogin(result.stdout) : null
    if (login) cachedUser = { login, at: now() }
    else if (result.failure === 'missing') cachedUser = { login: null, at: now() }
    else cachedUser = undefined
    return login
  })()
  pendingUser = ask
  void ask.finally(() => {
    if (pendingUser === ask) pendingUser = undefined
  })
  return ask
}

/**
 * For the panel's follow-up after a list without a user: waits for a `gh` lookup that is still
 * running, or gives the cached answer. Never starts `gh` itself.
 */
async function lateUser(): Promise<string | null> {
  if (pendingUser) return pendingUser
  if (cachedUser && now() - cachedUser.at < USER_CACHE_MS) return cachedUser.login
  return null
}

/** The user if `gh` has answered by now, otherwise null. Waits only for answers already on their way. */
async function userIfKnown(user: Promise<string | null>): Promise<string | null> {
  const notYet = Symbol('not yet')
  const value = await Promise.race([user, new Promise<typeof notYet>((resolve) => setTimeout(() => resolve(notYet), 0))])
  return value === notYet ? null : (value as string | null)
}

/** For tests: forget the cached user and use real time. */
export function resetCurrentUser(): void {
  cachedUser = undefined
  pendingUser = undefined
  now = () => Date.now()
}

/** For tests: replace the clock the user cache reads. */
export function setClock(clock: () => number): void {
  now = clock
}

async function listSessions(
  orca: OrcaWorkerApi,
  workspaceId: string | null | undefined,
  signal: AbortSignal
): Promise<SessionsAnswer> {
  const { workspace, folders } = await findWorkspace(orca, workspaceId)
  if (!workspace) return { state: 'no-workspace' }
  if (isRemoteHost(workspace.hostId)) return { state: 'remote', workspaceName: workspace.name }
  const avoidDirs = [workspace.path, ...folders]

  const git = await run('git', ['-C', workspace.path, 'remote', 'get-url', 'origin'], { signal, avoidDirs })
  if (git.failure === 'missing') return { state: 'error', message: 'Git not found. Install Git or check Orca’s PATH.', repo: null }
  if (git.failure === 'timeout') return { state: 'error', message: 'Git timed out after 15 seconds. Refresh to try again.', repo: null }
  if (git.failure === 'aborted') return { state: 'error', message: 'Session request canceled.', repo: null }
  if (git.failure === 'spawn') {
    return { state: 'error', message: 'Couldn’t start Git. Run git --version in a terminal to check it.', repo: null }
  }
  if (git.code !== 0 && /not a git repository/i.test(git.stderr)) {
    return { state: 'error', message: 'This folder isn’t a Git repo. Select a workspace that has one.', repo: null }
  }
  // Exit code 2 is "no such remote"; any other remote that is not on github.com lands here too.
  const repo = git.code === 0 ? repoFromRemote(git.stdout) : null
  if (!repo) return { state: 'no-repo', workspaceName: workspace.name }

  // Ask gh alongside fml. It only labels rows, so the list never waits for it past fml.
  const userAnswer = currentUser(avoidDirs)

  const args = JSON.stringify({ scope: 'repo', repository: repo, timeRange: TIME_RANGE, limit: SESSION_LIMIT })
  // Run inside the workspace so the CLI picks the org that owns this repository.
  const fml = await run('fml', ['tools', 'call', 'list-engineering-sessions', '--args', args], {
    cwd: workspace.path,
    signal,
    avoidDirs
  })
  const user = await userIfKnown(userAnswer)
  if (fml.failure === 'missing') return { state: 'not-set-up', reason: 'missing', repo }
  if (fml.failure === 'timeout') return { state: 'error', message: 'FML timed out after 15 seconds.', repo }
  if (fml.failure === 'aborted') return { state: 'error', message: 'Session request canceled.', repo }
  if (fml.code !== 0) {
    if (isAuthFailure(fml.stderr)) return { state: 'not-set-up', reason: 'login', repo }
    return { state: 'error', message: firstLine(fml.stderr) || 'The FML CLI failed without an error message.', repo }
  }
  const result = parseSessions(fml.stdout, user)
  if ('error' in result) {
    if (isAuthFailure(result.error)) return { state: 'not-set-up', reason: 'login', repo }
    return { state: 'error', message: result.error, repo }
  }
  return { state: 'ok', repo, me: user, sessions: result.sessions }
}

async function listAgents(orca: OrcaWorkerApi): Promise<AgentTarget[]> {
  const { agents } = await orca.host.call('agents.list')
  const targets: AgentTarget[] = []
  for (const agent of agents) {
    if (!agent.terminalId) continue
    targets.push({
      terminalId: agent.terminalId,
      title: agent.title ?? agent.agent ?? 'Agent',
      kind: agent.agent,
      shareCommand: shareCommandFor(agent.agent)
    })
  }
  return targets
}

function invalid(message: string): Error {
  return Object.assign(new Error(message), { code: 'invalid_input' })
}

async function send(orca: OrcaWorkerApi, input: SendInput): Promise<{ accepted: boolean; text: string }> {
  // Only type into an agent terminal of the focused workspace, and only text built here.
  const target = (await listAgents(orca)).find((a) => a.terminalId === input?.terminalId)
  if (!target) throw invalid('That agent terminal is unavailable. Pick an open agent.')
  let text: string
  if (input.action === 'continue') {
    if (typeof input.sessionId !== 'string' || !isCloudSessionId(input.sessionId)) {
      throw invalid('This session has no valid FML cloud session ID.')
    }
    text = continueText(input.sessionId)
  } else if (input.action === 'share') {
    if (!target.shareCommand) throw invalid('Pick Claude or Codex to share a session.')
    text = target.shareCommand
  } else {
    throw invalid('Unknown action.')
  }
  const { accepted } = await orca.host.call('terminal.sendText', {
    terminalId: target.terminalId,
    text,
    enter: false
  })
  return { accepted, text }
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('fml.sessions', (input, { signal }) => listSessions(orca, input?.workspaceId, signal))
  orca.panels.handle('fml.me', async () => ({ me: await lateUser() }))
  orca.panels.handle('fml.agents', async () => ({ agents: await listAgents(orca) }))
  orca.panels.handle('fml.send', (input) => send(orca, input))
}
