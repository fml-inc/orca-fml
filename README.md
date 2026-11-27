# FML for Orca

A right-sidebar panel that shows your teammates' recent coding-agent sessions for the focused
workspace's repository, using the FML CLI you already have installed and logged in.

- The worker (`src/worker.ts`) finds the focused workspace with `workspace.readContext` and
  `workspace.list`. It loads sessions only for a workspace whose id Orca gave (the focused one, or the
  one the panel passes) and that `workspace.list` lists with that id. If the list was cut short and
  leaves it out, the panel shows "No workspace selected" rather than guessing. It then reads `git remote get-url origin` to get `owner/repo`, and runs
  `fml tools call list-engineering-sessions` for the last 7 days (up to 20 sessions). Each load
  and refresh runs it once, and each run makes two FML backend requests: the CLI lists the tools,
  then calls the tool. Only github.com remotes count; a missing or non-GitHub origin shows "No usable
  origin remote". A missing `git`, a `git` timeout, or a folder that isn’t a Git repo shows
  its own short error instead.
- Each row shows the session summary when FML returns one, otherwise the first prompt; then the
  worktree folder and branch, the person and start time, and the agent and model.
- The worker also runs `gh api user --jq .login` to learn your GitHub username (managed accounts
  with an underscore, such as `jane_acme`, work). It keeps a successful answer for 5 minutes, so
  after `gh auth switch` or `gh auth logout` the old account can still show as "You" for up to 5
  minutes; after that, a signed-out `gh` is asked again on every refresh. `gh` gets 3 seconds, and
  the list never waits for it after `fml` answers. If `gh` is still running, the panel makes a
  follow-up `fml.me` request that waits for that answer (it never starts `gh` or `fml` again) and
  relabels the rows when it arrives. When `gh` is installed and signed in, your rows say "You" and an
  Everyone / Teammates choice appears (Teammates hides your rows; the choice is remembered). When
  `gh` is missing or signed out, rows show usernames only and the choice is hidden.
- When FML returns no sessions, the panel says there are none for the repository in the last 7
  days, and to run `fml status` in the workspace's terminal to see the org in use, or
  `fml org <slug>` to change the saved org. When Teammates hides every row, it says the latest
  sessions (up to 20) are all yours. That text lives in `src/copy.ts`.
- When the focused workspace changes, the old list is cleared and a spinner shows until the new
  workspace's list arrives, so a row from the last repository cannot be typed into this one's agent.
- "Type context prompt" types `Use FML to read session <id> for context.` into an agent terminal of
  the focused workspace. "Type share command" types `/fml share` (Claude) or `$fml share` (Codex).
  Neither presses Enter.
- Remote (SSH) workspaces are not supported yet.
- macOS and Linux only. Commands are looked up by bare name, so on Windows `fml.cmd`, `git.exe`
  and `gh.exe` are not found.

Access it asks for: `workspace:read`, `agent:read`, `terminal:send`. It runs `git`, `fml` and `gh` as
local processes from the worker, with a 15 second limit (3 seconds for `gh`). Each command is
resolved to an absolute path first, from the absolute folders in `PATH` plus `~/.local/bin`,
`/usr/local/bin`, `/opt/homebrew/bin`, `/usr/bin` and `/bin`. Relative and empty `PATH` entries are
dropped, and so are absolute entries inside the focused workspace's folder, inside any local
workspace folder Orca lists, or inside a `node_modules` folder. That way a workspace cannot supply
its own `fml`, `git`, `gh` or the `node` that `fml` runs on. The fallback folders above always stay.
Version-manager shim folders (proto, asdf, mise) go last.

## Develop

```sh
orca plugin types .
orca plugin test . --json      # worker and panel tests; git and fml are faked
orca plugin check . --json     # renders every state in src/panel.check.ts
orca plugin validate . --json
orca plugin dev watch .        # loads the folder into Orca; needs your approval
```

There is no `node_modules`; `src/node.d.ts` declares the few Node built-ins the worker uses, so
type-check with any TypeScript 5: `tsc -p .`.
