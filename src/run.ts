// Runs a local command for the worker. Tests replace it by setting
// `globalThis.__FML_RUN__`, so no test ever starts git or fml.
import { execFile } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, normalize } from 'node:path'

export type RunResult = {
  /** Exit code, or null when the process did not exit normally. */
  code: number | null
  stdout: string
  stderr: string
  /** `missing`: the command was not found. `timeout`: it ran too long and was stopped. */
  failure?: 'missing' | 'timeout' | 'aborted' | 'spawn'
}

export type RunOptions = {
  cwd?: string
  timeoutMs?: number
  signal?: AbortSignal
  /** Workspace folders: `PATH` entries inside them are skipped when finding the command. */
  avoidDirs?: string[]
}
export type Runner = (command: string, args: string[], options?: RunOptions) => Promise<RunResult>

export const DEFAULT_TIMEOUT_MS = 15_000

/**
 * Orca may start the worker with a short PATH (a GUI app on macOS gets launchd's), so add the
 * places installers usually put `fml` after whatever PATH already has.
 *
 * `fml` is a Node script, and the worker runs it inside the workspace so the CLI can tell which
 * repository it is in. Version-manager shims (proto, asdf, mise) would then pick the Node version
 * the workspace's `.nvmrc` asks for, and refuse to run when that version is not installed. So shim
 * folders go last: a plain Node install wins when there is one, and nothing changes when there isn't.
 *
 * Relative and empty entries are dropped. Commands run with the workspace as their working
 * directory, so an entry such as `./bin` or an empty one would let the repository choose which
 * `fml`, `git`, `gh` or `node` runs with the engineer's account. For the same reason, absolute
 * entries inside any of `avoidDirs` (the workspace folders Orca lists) or inside a `node_modules`
 * folder are dropped. The fallback folders are added after that check, so they always stay.
 */
export function searchPath(current: string | undefined = process.env.PATH, avoidDirs: string[] = []): string {
  const extra = [join(homedir(), '.local', 'bin'), '/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin']
  const parts = (current ?? '')
    .split(delimiter)
    .filter((dir) => dir !== '' && isAbsolute(dir))
    .filter((dir) => !inNodeModules(dir) && !avoidDirs.some((root) => isAbsolute(root) && isInside(dir, root)))
  for (const dir of extra) if (!parts.includes(dir)) parts.push(dir)
  const shims = parts.filter(isShimFolder)
  return [...parts.filter((dir) => !isShimFolder(dir)), ...shims].join(delimiter)
}

/** Normalized, without a trailing slash, and lower case, since macOS folders usually ignore case. */
function comparable(dir: string): string {
  const clean = normalize(dir).replace(/\/+$/, '')
  return (clean || '/').toLowerCase()
}

function isInside(dir: string, root: string): boolean {
  const d = comparable(dir)
  const r = comparable(root)
  return d === r || d.startsWith(r.endsWith('/') ? r : `${r}/`)
}

function inNodeModules(dir: string): boolean {
  return /(^|[\\/])node_modules([\\/]|$)/.test(dir)
}

function isShimFolder(dir: string): boolean {
  return /[\\/]\.(proto|asdf|mise)[\\/]|[\\/]mise[\\/]shims$/.test(dir)
}

function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * The absolute path of `command` in the first `searchPath` folder that has it, or null.
 * The worker never launches a command by bare name, so the OS never searches the working directory.
 */
export function resolveCommand(
  command: string,
  path: string = searchPath(),
  isExecutable: (path: string) => boolean = isExecutableFile
): string | null {
  for (const dir of path.split(delimiter)) {
    if (!isAbsolute(dir)) continue
    const candidate = join(dir, command)
    if (isExecutable(candidate)) return candidate
  }
  return null
}

const realRun: Runner = (command, args, options = {}) =>
  new Promise((resolve) => {
    const path = searchPath(process.env.PATH, options.avoidDirs)
    const file = resolveCommand(command, path)
    if (!file) return resolve({ code: null, stdout: '', stderr: '', failure: 'missing' })
    execFile(
      file,
      args,
      {
        cwd: options.cwd,
        timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        signal: options.signal,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, PATH: path, NO_COLOR: '1' }
      },
      (error, stdout, stderr) => {
        const out = String(stdout ?? '')
        const err = String(stderr ?? '')
        if (!error) return resolve({ code: 0, stdout: out, stderr: err })
        const e = error
        if (e.code === 'ENOENT') return resolve({ code: null, stdout: out, stderr: err, failure: 'missing' })
        if (e.name === 'AbortError') return resolve({ code: null, stdout: out, stderr: err, failure: 'aborted' })
        if (e.killed) return resolve({ code: null, stdout: out, stderr: err, failure: 'timeout' })
        if (typeof e.code === 'number') return resolve({ code: e.code, stdout: out, stderr: err })
        resolve({ code: null, stdout: out, stderr: err || e.message, failure: 'spawn' })
      }
    )
  })

export function run(command: string, args: string[], options?: RunOptions): Promise<RunResult> {
  const override = (globalThis as { __FML_RUN__?: Runner }).__FML_RUN__
  return (override ?? realRun)(command, args, options)
}
