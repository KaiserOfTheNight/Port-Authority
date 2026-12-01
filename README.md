<div align="center">

# Port Authority

**Every listening port, the process behind it, the project it belongs to, and the branch you're on — in one fast view.**

[![npm](https://img.shields.io/npm/v/portauthority?color=cb3837&logo=npm)](https://www.npmjs.com/package/portauthority)
[![downloads](https://img.shields.io/npm/dm/portauthority)](https://www.npmjs.com/package/portauthority)
[![CI](https://github.com/KaiserOfTheNight/Port-Authority/actions/workflows/ci.yml/badge.svg)](https://github.com/KaiserOfTheNight/Port-Authority/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/portauthority)](LICENSE)
[![node](https://img.shields.io/node/v/portauthority)](package.json)

<img src="docs/demo.svg" alt="Port Authority showing ports, processes, projects and git branches in a terminal" width="871">

</div>

You know the dance. Something is on port 3000, but which of your six terminals is it? `lsof -i :3000` gives you a PID. `ps` gives you a command. Now you're `cd`-ing around trying to remember where that project lives and what branch you left it on.

**Port Authority answers all of it in one scan:**

| | |
|---|---|
| **Port** | every TCP socket in `LISTEN` |
| **Process** | the actual app, named (`next`, `vite`, `express`, `postgres`) not just `node` |
| **Project** | the folder it was launched from |
| **Branch** | the git branch, read straight from `.git/HEAD` |
| **Bind** | `local` only or exposed on the network |
| **Kill** | one key, no PID hunting |

It is a single Node file tree with **zero runtime dependencies**, and it treats Windows as a first-class platform instead of an afterthought.

## Install

```bash
# try it without installing
npx portauthority

# or install it
npm install -g portauthority
```

Both `portauthority` and `ports` are installed as commands.

Requires **Node 18+**. Works on Windows, macOS and Linux.

## Quick start

```bash
ports                    # interactive full-screen view
ports --once             # print one table and exit
ports --json             # machine-readable output
ports --kill 3000        # stop whatever owns :3000
ports --demo             # sample data, no scanning (great for screenshots)
```

### Interactive keys

| Key | Action |
| --- | --- |
| `↑` / `↓` | move |
| `k` | kill the selected process (asks first) |
| `o` | open the port in your browser |
| `r` | refresh now |
| `a` | show / hide background services |
| `q` | quit |

The view refreshes every 3 seconds by default (`--interval` to change it).

## Options

| Option | Description |
| --- | --- |
| `-a, --all` | include background and system services |
| `-p, --port <n>` | show only one port |
| `--kill <n>` | kill the process listening on a port |
| `-y, --yes` | skip confirmation when killing |
| `-1, --once` | print a table once and exit |
| `--json` | emit JSON instead of a table |
| `--no-color` | disable ANSI colors |
| `--interval <ms>` | TUI refresh interval (default `3000`) |
| `--demo` | use built-in sample data |
| `-h, --help` | show help |
| `-v, --version` | print the version |

Piping works the way you'd expect: when stdout is not a TTY, `ports` prints a static table instead of starting the full-screen view. Add `--no-color` for clean logs.

## JSON output

```bash
ports --json | jq '.ports[] | select(.port == 3000)'
```

```json
{
  "at": "2026-12-01T13:04:13.019Z",
  "platform": "win32",
  "demo": false,
  "total": 17,
  "hidden": 14,
  "ports": [
    {
      "port": 3000,
      "protocol": "tcp",
      "bind": "local",
      "addresses": ["127.0.0.1"],
      "pid": 8124,
      "process": "node",
      "framework": "next",
      "project": "C:\\Users\\you\\code\\acme-web",
      "projectName": "acme-web",
      "branch": "feat/checkout",
      "background": false,
      "command": "node C:\\Users\\you\\code\\acme-web\\node_modules\\next\\dist\\bin\\next dev --turbo"
    }
  ]
}
```

The shape is stable; `ports` is safe to use from scripts, status bars and dashboards.

## How it works

| Platform | Listening sockets | Process info | Project directory |
| --- | --- | --- | --- |
| **Linux** | `ss -tlnp`, falling back to `lsof` | `/proc/<pid>` | `/proc/<pid>/cwd` |
| **macOS** | `lsof -nP -iTCP -sTCP:LISTEN` | `lsof` + `ps` | `lsof -d cwd` |
| **Windows** | `netstat -ano -p tcp` | one warm PowerShell session querying `Win32_Process`, cached by PID | best-effort from the command line |

### Why Windows is actually fast

Starting PowerShell costs 1–3 seconds. Spawning a new process for every port lookup makes a "simple" scan take 5–8 seconds — which is how most cross-platform port tools end up feeling broken on Windows.

Port Authority starts **one** PowerShell host per session and feeds it queries over stdin. The first scan pays the startup cost; every TUI refresh after that is a `netstat` call (~200 ms) plus a cache hit. Process command lines are cached by PID, and PIDs that disappeared are evicted, so servers you start and stop are picked up automatically.

### Framework naming

A process named `node` is not useful. Port Authority looks at the command line **and** the project's `package.json` dependencies to label the app:

```text
node …/node_modules/next/dist/bin/next dev   →  next
node …/node_modules/vite/bin/vite.js         →  vite
python -m uvicorn app:app                    →  uvicorn
postgres -D /var/lib/postgresql              →  postgres
```

Detection is gated on the real process family, so VS Code's `Code.exe --type=utility node.mojom…` helpers are not mislabelled as Node servers.

### Project + branch detection

Projects are found by walking up to the nearest `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `Gemfile`, `*.csproj`, `.git`, and friends. Paths inside `node_modules`, `.venv` and `site-packages` resolve to their containing project by **containment**, not by walking to the filesystem root — no `git` subprocess required.

The branch is read directly from `.git/HEAD`, including linked worktrees. A detached HEAD shows the short commit SHA instead of a branch name.

## What gets hidden

`ports` hides system services (svchost, launchd, systemd), desktop apps and editors (VS Code, Cursor, terminals, Slack, browsers) because they open sockets for IPC and are almost never the server you're hunting for. Real servers and databases are never hidden.

Use `--all` (or press `a`) to see everything.

## Caveats

- **TCP only.** UDP listeners are not scanned yet.
- **Windows project detection is best-effort.** Windows does not expose another process's current directory, so a server started as `node server.js` inside a folder may not resolve to a project. Dev servers launched through `node_modules` (Next, Vite, etc.) resolve reliably.
- **Other users' processes** may show no PID or command line on Unix without running elevated.
- **Killing is forceful.** Windows uses `taskkill /T /F` (the process tree); Unix uses `SIGKILL`.

No telemetry, no network calls. The only thing Port Authority talks to is your own machine.

## Development

```bash
git clone https://github.com/KaiserOfTheNight/Port-Authority.git
cd Port-Authority

npm test                        # node:test, no dependencies to install
node bin/portauthority.js       # run from source
node bin/portauthority.js --demo
npm run demo:svg                # regenerate docs/demo.svg
```

The code is deliberately small and boring:

```text
bin/portauthority.js   executable
src/cli.js             argument parsing, one-shot output, kill
src/collect.js         scan orchestration + host ownership
src/platform.js        Windows / Linux / macOS collectors
src/pshost.js          persistent PowerShell host
src/parse.js           pure parsers (easy to test)
src/enrich.js          project, framework, branch, background detection
src/render.js          table + full-screen renderer
src/tui.js             raw-mode interactive view
src/theme.js           ANSI helpers
src/demo.js            sample data
```

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Abderrazzak Elouazghi

---

If Port Authority saved you a `lsof | grep | kill` dance, a ⭐ helps other people find it.
