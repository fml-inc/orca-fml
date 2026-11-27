// The few Node built-ins src/run.ts uses. The plugin has no node_modules, so these stand in for
// @types/node; Orca's worker runs on Node, where the real modules exist.
declare module 'node:child_process' {
  export type ExecFileError = Error & { code?: string | number; killed?: boolean; signal?: string | null }
  export function execFile(
    file: string,
    args: readonly string[],
    options: {
      cwd?: string
      timeout?: number
      signal?: AbortSignal
      maxBuffer?: number
      windowsHide?: boolean
      env?: Record<string, string | undefined>
    },
    callback: (error: ExecFileError | null, stdout: string, stderr: string) => void
  ): unknown
}

declare module 'node:fs' {
  export const constants: { X_OK: number }
  export function accessSync(path: string, mode?: number): void
  export function statSync(path: string): { isFile(): boolean }
}

declare module 'node:os' {
  export function homedir(): string
}

declare module 'node:path' {
  export const delimiter: string
  export function join(...parts: string[]): string
  export function isAbsolute(path: string): boolean
  export function normalize(path: string): string
}

declare const process: { env: Record<string, string | undefined> }
