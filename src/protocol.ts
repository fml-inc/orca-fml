// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

/** One session row, already shaped for display by the worker. */
export type SessionRow = {
  /** The id FML returns. A `p1.` id is what "Continue from this" types. */
  id: string
  /** True when `id` is a `p1.` cloud session id. */
  canContinue: boolean
  /** GitHub username of whoever ran the session. */
  person: string | null
  /** True when `person` is the GitHub user `gh` is signed in as. False when that user is unknown. */
  mine: boolean
  agent: string | null
  model: string | null
  /** The session summary when FML has one, otherwise the first prompt; cut to about two lines. */
  title: string | null
  /** True when `title` is FML's summary rather than the first prompt. */
  titleIsSummary: boolean
  /** Last folder of the session's working directory, usually the worktree name. */
  folder: string | null
  branch: string | null
  /** Epoch ms when the start time parsed; null otherwise. */
  startedAt: number | null
  /** The start time as FML printed it, shown when it did not parse. */
  startedText: string | null
}

export type SessionsAnswer =
  | { state: 'no-workspace' }
  | { state: 'remote'; workspaceName: string }
  | { state: 'no-repo'; workspaceName: string }
  | { state: 'not-set-up'; reason: 'missing' | 'login'; repo: string }
  | { state: 'error'; message: string; repo: string | null }
  /** `me` is the GitHub username from `gh api user`, or null when `gh` is missing or signed out. */
  | { state: 'ok'; repo: string; me: string | null; sessions: SessionRow[] }

export type AgentTarget = {
  terminalId: string
  title: string
  /** Agent kind from `agents.list`, such as `claude` or `codex`. */
  kind: string | null
  /** The share command for this agent kind, or null when FML has none for it. */
  shareCommand: string | null
}

export type SendInput =
  | { terminalId: string; action: 'continue'; sessionId: string }
  | { terminalId: string; action: 'share' }

declare module 'orca' {
  interface PluginRequests {
    /** Recent FML sessions for the focused workspace's repository. */
    'fml.sessions': { input: { workspaceId?: string | null }; output: SessionsAnswer }
    /**
     * The GitHub username once a `gh` lookup that was still running finishes, or the cached one.
     * The panel asks after a list came back without a user, so the rows can say "You".
     */
    'fml.me': { output: { me: string | null } }
    /** Agent terminals in the focused workspace that the panel can type into. */
    'fml.agents': { output: { agents: AgentTarget[] } }
    /** Types a hand-off line into an agent terminal without pressing Enter. */
    'fml.send': { input: SendInput; output: { accepted: boolean; text: string } }
  }
}
