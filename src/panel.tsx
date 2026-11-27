// The FML sidebar panel. All data and terminal writes go through src/worker.ts.
import {
  atom,
  Box,
  Button,
  Callout,
  EmptyState,
  host,
  IconButton,
  on,
  plugin,
  RadioGroup,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import type { AgentTarget, SendInput, SessionRow, SessionsAnswer } from './protocol'
import { emptyList, teammatesEmpty } from './copy'
import { sameUser } from './repo'

const answer = atom<SessionsAnswer | null>(null)
const loading = atom(false)
const agents = atom<AgentTarget[]>([])
const chosen = atom<string | null>(null)
const notice = atom<{ tone: 'success' | 'danger'; text: string } | null>(null)

type Audience = 'everyone' | 'teammates'
/** Whose sessions the list shows; kept across panel runs. */
const audience = atom<Audience>('audience', 'everyone', { persist: 'plugin' })

/** The workspace the last sessions request was for; undefined until one is made. */
let requestedFor: string | null | undefined
let requestSeq = 0
let agentSeq = 0

async function loadSessions(workspaceId: string | null): Promise<void> {
  requestedFor = workspaceId
  const seq = ++requestSeq
  set(loading, true)
  try {
    const next = await plugin.request('fml.sessions', { workspaceId }, { timeoutMs: 30_000 })
    if (seq !== requestSeq) return
    set(answer, next)
    if (next.state === 'ok' && next.me === null && next.sessions.length > 0) void loadLateUser(seq)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (seq === requestSeq) set(answer, { state: 'error', message, repo: null })
  } finally {
    if (seq === requestSeq) set(loading, false)
  }
}

/**
 * `gh` can answer after `fml`, so the list arrives without a user. Ask the worker once for the
 * answer it is still waiting on, and relabel the rows without asking FML again.
 */
async function loadLateUser(seq: number): Promise<void> {
  let me: string | null
  try {
    ;({ me } = await plugin.request('fml.me'))
  } catch {
    return
  }
  const current = read(answer)
  if (!me || seq !== requestSeq || current?.state !== 'ok' || current.me !== null) return
  set(answer, { ...current, me, sessions: current.sessions.map((row) => ({ ...row, mine: sameUser(row.person, me) })) })
}

async function loadAgents(): Promise<void> {
  // An older answer that lands late must not replace a newer one, such as the last workspace's agents.
  const seq = ++agentSeq
  try {
    const { agents: list } = await plugin.request('fml.agents')
    if (seq !== agentSeq) return
    set(agents, list)
    const current = read(chosen)
    if (!list.some((a) => a.terminalId === current)) set(chosen, list.length === 1 ? list[0].terminalId : null)
  } catch {
    if (seq !== agentSeq) return
    set(agents, [])
    set(chosen, null)
  }
}

function refresh(): void {
  void loadSessions(requestedFor ?? null)
  void loadAgents()
}

async function sendToAgent(input: SendInput): Promise<void> {
  const target = read(agents).find((a) => a.terminalId === input.terminalId)
  try {
    const result = await plugin.request('fml.send', input)
    set(
      notice,
      result.accepted
        ? { tone: 'success', text: `Press Enter in ${target?.title ?? 'the agent terminal'} to send.` }
        : { tone: 'danger', text: 'The terminal did not accept the text.' }
    )
  } catch (error) {
    set(notice, { tone: 'danger', text: error instanceof Error ? error.message : String(error) })
  }
}

export function setup(ctx: PanelContext): void {
  // Module variables can outlive a panel run; start each run clean.
  requestedFor = undefined
  requestSeq++
  agentSeq++
  ctx.subscriptions.push(
    on('workspace.changed', ({ context }) => {
      const id = context?.workspaceId ?? null
      if (id !== requestedFor) {
        // Drop the last workspace's rows at once, so none of them can be typed into this
        // workspace's agent while the new list loads.
        set(notice, null)
        set(answer, null)
        void loadSessions(id)
      }
      void loadAgents()
    }),
    on('agent.status.changed', () => void loadAgents())
  )
  // workspace.changed replays the current context on subscribe; this covers a host that does not.
  void host.call('workspace.readContext').then(
    (context) => {
      if (requestedFor === undefined) void loadSessions(context?.workspaceId ?? null)
    },
    () => {
      if (requestedFor === undefined) void loadSessions(null)
    }
  )
  void loadAgents()
}

function AgentPicker() {
  const list = read(agents)
  if (list.length === 0) {
    return (
      <Text muted size="xs">
        Open an agent terminal in this workspace.
      </Text>
    )
  }
  if (list.length === 1) {
    return (
      <Text muted size="xs">
        Types into {list[0].title}
      </Text>
    )
  }
  return (
    <Select
      label="Agent terminal"
      placeholder="Pick an agent"
      value={read(chosen) ?? undefined}
      options={list.map((a) => ({ value: a.terminalId, label: a.title }))}
      onChange={(value) => set(chosen, value)}
    />
  )
}

function HandOff() {
  const terminalId = read(chosen)
  const target = read(agents).find((a) => a.terminalId === terminalId)
  const disabled = !target || !target.shareCommand
  const tooltip = !target
    ? 'Pick an agent first'
    : target.shareCommand
      ? `Types ${target.shareCommand}. Press Enter in the terminal to run it.`
      : 'Pick Claude or Codex to share'
  return (
    <Button
      size="sm"
      variant="outline"
      icon="upload"
      tooltip={tooltip}
      disabled={disabled}
      onPress={() => (target ? sendToAgent({ terminalId: target.terminalId, action: 'share' }) : undefined)}
    >
      Type share command
    </Button>
  )
}

/** Worktree folder and branch, such as "app · hubot/sessions-pagination". */
function whereText(row: SessionRow): string | null {
  const parts = [row.folder, row.branch].filter((p): p is string => p !== null)
  return parts.length > 0 ? parts.join(' · ') : null
}

function agentText(row: SessionRow): string | null {
  const parts = [row.agent, row.model].filter((p): p is string => p !== null)
  return parts.length > 0 ? parts.join(' · ') : null
}

function SessionCard({ row }: { row: SessionRow }) {
  const terminalId = read(chosen)
  const where = whereText(row)
  const agent = agentText(row)
  return (
    <Box border radius="md" padding="sm" direction="column" gap="xs">
      <Text size="sm" weight="medium">
        {row.title ?? 'Untitled session'}
      </Text>
      {where ? (
        <Text muted size="xs" truncate>
          {where}
        </Text>
      ) : null}
      <Text size="xs">
        {row.mine ? 'You' : (row.person ?? 'Unknown user')}
        {' · '}
        {row.startedAt !== null ? <RelativeTime at={row.startedAt} muted /> : (row.startedText ?? '')}
      </Text>
      <Row gap="xs" justify="between" align="center">
        <Text muted size="xs" truncate>
          {agent ?? ''}
        </Text>
        <Button
          size="xs"
          variant="ghost"
          icon="next"
          disabled={!row.canContinue || !terminalId}
          tooltip={!row.canContinue ? 'No FML cloud session ID' : !terminalId ? 'Pick an agent first' : undefined}
          onPress={() =>
            terminalId ? sendToAgent({ terminalId, action: 'continue', sessionId: row.id }) : undefined
          }
        >
          Type context prompt
        </Button>
      </Row>
    </Box>
  )
}

function AudienceToggle() {
  return (
    <RadioGroup
      label="Show sessions from"
      labelHidden
      orientation="horizontal"
      value={read(audience)}
      options={[
        { value: 'everyone', label: 'Everyone' },
        { value: 'teammates', label: 'Teammates' }
      ]}
      onChange={(value) => set(audience, value === 'teammates' ? 'teammates' : 'everyone')}
    />
  )
}

function Body({ value }: { value: SessionsAnswer }) {
  switch (value.state) {
    case 'no-workspace':
      return <EmptyState icon="folder" title="No workspace selected" description="Select a workspace to see sessions for its repo." />
    case 'remote':
      return <EmptyState icon="globe" title="Local workspaces only" />
    case 'no-repo':
      return (
        <EmptyState
          icon="branch"
          title="No usable origin remote"
          description="Set this workspace’s origin remote to its GitHub repo."
        />
      )
    case 'not-set-up':
      return value.reason === 'missing' ? (
        <Callout tone="warning" icon="wrench" title="FML CLI not found">
          <Text>Install the FML CLI, run fml login, then refresh.</Text>
        </Callout>
      ) : (
        <Callout tone="warning" icon="info" title="Not signed in to FML">
          <Text>Run fml login in a terminal, then refresh.</Text>
        </Callout>
      )
    case 'error':
      return (
        <Callout tone="danger" icon="error" title="Couldn’t load sessions">
          <Text>{value.message}</Text>
        </Callout>
      )
    case 'ok':
      if (value.sessions.length === 0) {
        return (
          <EmptyState
            icon="activity"
            title={emptyList.title}
            description={emptyList.description(value.repo)}
          />
        )
      }
      // Teammates hides your own sessions; it can only do that once gh says who you are.
      const shown =
        value.me !== null && read(audience) === 'teammates' ? value.sessions.filter((row) => !row.mine) : value.sessions
      if (shown.length === 0) {
        return <EmptyState icon="activity" title={teammatesEmpty.title} description={teammatesEmpty.description} />
      }
      return (
        <Stack gap="sm">
          {shown.map((row) => (
            <SessionCard key={row.id} row={row} />
          ))}
        </Stack>
      )
  }
}

function repoOf(value: SessionsAnswer | null): string | null {
  if (!value) return null
  if (value.state === 'ok' || value.state === 'not-set-up') return value.repo
  if (value.state === 'error') return value.repo
  return null
}

export default function Panel() {
  const value = read(answer)
  const busy = read(loading)
  const message = read(notice)
  const repo = repoOf(value)
  const showActions = value?.state === 'ok'
  const canFilter = value?.state === 'ok' && value.me !== null && value.sessions.length > 0
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Stack gap="none">
          <Text weight="semibold">{repo ?? 'FML sessions'}</Text>
          {repo ? (
            <Text muted size="xs">
              Last 7 days
            </Text>
          ) : null}
        </Stack>
        <IconButton icon="refresh" label="Refresh" size="sm" variant="ghost" disabled={busy} onPress={refresh} />
      </Row>
      {canFilter ? <AudienceToggle /> : null}
      {showActions ? (
        <Stack gap="xs">
          <AgentPicker />
          <HandOff />
        </Stack>
      ) : null}
      {message ? (
        <Text tone={message.tone} size="xs">
          {message.text}
        </Text>
      ) : null}
      {value === null ? <Spinner label="Loading sessions" /> : <Body value={value} />}
    </Stack>
  )
}
