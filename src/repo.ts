// Pure helpers the worker uses; kept apart so tests can call them directly.

/**
 * Turns a GitHub remote URL into `owner/repo`, or null when it is not one.
 * Handles `git@github.com:owner/repo.git`, `ssh://git@github.com/owner/repo.git` and
 * `https://github.com/owner/repo(.git)`. Remotes on other hosts, and local paths, give null:
 * FML's repository names are GitHub's, so `gitlab.com/acme/app` must not match `acme/app`.
 */
export function repoFromRemote(remote: string): string | null {
  const url = remote.trim()
  if (!url) return null
  let path: string
  const scp = /^(?:[\w.-]+@)?([\w.-]+):(.+)$/.exec(url)
  if (scp && !url.includes('://')) {
    if (scp[1].toLowerCase() !== 'github.com') return null
    path = scp[2]
  } else {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return null
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'ssh:') return null
    if (parsed.hostname.toLowerCase() !== 'github.com') return null
    path = parsed.pathname
  }
  const parts = path
    .replace(/\.git\/?$/, '')
    .split('/')
    .filter(Boolean)
  if (parts.length !== 2) return null
  const [owner, repo] = parts
  if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) return null
  return `${owner}/${repo}`
}

/** A cloud session id as FML's web app and agents read it: `p1.` and base64url. */
export function isCloudSessionId(id: string): boolean {
  return /^p1\.[A-Za-z0-9_-]+$/.test(id) && id.length <= 1024
}

/** What to type so an agent of this kind runs FML's share workflow. */
export function shareCommandFor(kind: string | null): string | null {
  if (kind === 'claude') return '/fml share'
  if (kind === 'codex') return '$fml share'
  return null
}

export function continueText(sessionId: string): string {
  return `Use FML to read session ${sessionId} for context.`
}

/** About two lines of the sidebar card; the panel cannot clamp lines itself. */
export const TITLE_PREVIEW = 120

/** Flattens whitespace and cuts to `max` characters, or null when there is no text. */
export function previewText(value: unknown, max: number = TITLE_PREVIEW): string | null {
  if (typeof value !== 'string') return null
  const flat = value.replace(/\s+/g, ' ').trim()
  if (!flat) return null
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/** The last folder of a path, such as `my-app` for `/home/dev/code/my-app/`. */
export function folderName(path: unknown): string | null {
  if (typeof path !== 'string') return null
  const parts = path.trim().split(/[\\/]+/).filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : null
}

/** GitHub usernames compare without case. */
export function sameUser(a: string | null, b: string | null): boolean {
  return a !== null && b !== null && a.toLowerCase() === b.toLowerCase()
}

/** FML prints times like "Nov 26, 2026, 7:45 AM UTC"; numbers are epoch ms. */
export function parseStartedAt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

/** True when stderr says the CLI has no usable login. */
export function isAuthFailure(stderr: string): boolean {
  return /not authenticated|authentication expired|fml login/i.test(stderr)
}

/** A workspace on another machine: `workspace.list` names an ssh or runtime host. */
export function isRemoteHost(hostId: string | null): boolean {
  return hostId !== null && hostId !== 'local'
}
