import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createTheme, supportsColor } from './theme.js';
import { collect } from './collect.js';
import { killPid } from './kill.js';
import { createPowerShellHost } from './pshost.js';
import { renderTable } from './render.js';
import { runTui } from './tui.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const HELP = `
  Port Authority — see what's actually running on your machine.

  Usage
    ports                      interactive view (TTY) or a table (piped)
    ports --once               print a table and exit
    ports --json               machine-readable output
    ports --all                include background / system services
    ports --port 3000          only show one port
    ports --kill 3000          kill whatever is listening on :3000
    ports --demo               run with sample data (no scanning)

  Options
    -a, --all                  include background services
    -p, --port <n>             filter to one port
        --kill <n>             kill the process listening on a port
    -y, --yes                  skip the confirmation prompt when killing
    -1, --once                 print once and exit
        --json                 JSON output
        --no-color             disable colors
        --interval <ms>        refresh interval (default 3000)
        --demo                 use built-in sample data
    -h, --help                 show this help
    -v, --version              show the version

  Keys (interactive)
    ↑/↓  move      k  kill      o  open in browser
    r    refresh   a  show/hide background services      q  quit
`;

function parseArgs(argv) {
  const options = {
    all: false,
    json: false,
    once: false,
    noColor: false,
    demo: false,
    yes: false,
    help: false,
    version: false,
    interval: 3000,
    port: null,
    kill: null,
    error: null,
  };

  const takeValue = (name, index) => {
    const value = argv[index];
    if (value == null || value.startsWith('-')) {
      options.error = `${name} needs a value`;
      return null;
    }
    return value;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case '-h':
      case '--help':
        options.help = true;
        break;
      case '-v':
      case '--version':
        options.version = true;
        break;
      case '--json':
        options.json = true;
        break;
      case '-1':
      case '--once':
        options.once = true;
        break;
      case '--no-color':
        options.noColor = true;
        break;
      case '-a':
      case '--all':
        options.all = true;
        break;
      case '--demo':
        options.demo = true;
        break;
      case '-y':
      case '--yes':
        options.yes = true;
        break;
      case '-p':
      case '--port': {
        const value = takeValue(arg, ++index);
        if (value != null) options.port = Number(value);
        break;
      }
      case '--kill': {
        const value = takeValue(arg, ++index);
        if (value != null) options.kill = value;
        break;
      }
      case '--interval': {
        const value = takeValue(arg, ++index);
        if (value != null) options.interval = Math.max(500, Number(value) || 3000);
        break;
      }
      default:
        if (arg.startsWith('--kill=')) options.kill = arg.slice('--kill='.length);
        else if (arg.startsWith('--port=')) options.port = Number(arg.slice('--port='.length));
        else if (arg.startsWith('--interval=')) {
          options.interval = Math.max(500, Number(arg.slice('--interval='.length)) || 3000);
        } else if (arg.startsWith('-')) {
          options.error = `unknown option ${arg}`;
        }
    }
  }

  if (options.port != null && !Number.isInteger(options.port)) options.error = 'port must be a number';
  if (options.kill != null && !/^\d+$/.test(String(options.kill))) {
    options.error = '--kill needs a port number';
  }
  return options;
}

function confirm(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(/^y(es)?$/i.test(answer.trim()));
    });
  });
}

/**
 * A one-line "Scanning ports…" message on stderr. PowerShell needs a moment to
 * warm up on Windows, and silence feels broken.
 */
function createStatus() {
  const enabled = Boolean(process.stderr.isTTY);
  return {
    show(text) {
      if (enabled) process.stderr.write(text);
    },
    clear() {
      if (enabled) process.stderr.write('\r\x1b[2K');
    },
  };
}

function toJson(data, options) {
  return {
    at: new Date(data.at).toISOString(),
    platform: process.platform,
    demo: Boolean(options.demo),
    total: data.total,
    hidden: data.hidden,
    ports: data.entries.map((entry) => ({
      port: entry.port,
      protocol: entry.protocol,
      bind: entry.bind,
      addresses: entry.addresses,
      pid: entry.pid,
      process: entry.process,
      framework: entry.framework,
      project: entry.project,
      projectName: entry.projectName,
      branch: entry.branch,
      background: entry.background,
      command: entry.command,
    })),
  };
}

async function handleKill(options) {
  const port = Number(options.kill);
  if (!Number.isInteger(port) || port <= 0) {
    process.stderr.write('portauthority: --kill needs a port number\n');
    process.exitCode = 1;
    return;
  }

  const data = await collect({ all: true, demo: options.demo, port });
  if (data.entries.length === 0) {
    process.stderr.write(`portauthority: nothing is listening on :${port}\n`);
    process.exitCode = 1;
    return;
  }

  const withPid = data.entries.filter((entry) => entry.pid != null);
  if (withPid.length === 0) {
    process.stderr.write(`portauthority: found :${port} but could not determine its pid\n`);
    process.exitCode = 1;
    return;
  }

  const first = data.entries[0];
  const label = `${first.framework || first.process || 'process'} on :${port}`;
  const pids = [...new Set(withPid.map((entry) => entry.pid))];

  if (!options.yes && !options.demo) {
    if (!process.stdin.isTTY) {
      process.stderr.write('portauthority: refusing to kill without --yes in a non-interactive shell\n');
      process.exitCode = 1;
      return;
    }
    const ok = await confirm(`Kill ${label} (pid ${pids.join(', ')})? [y/N] `);
    if (!ok) {
      process.stdout.write('aborted\n');
      return;
    }
  }

  let failures = 0;
  for (const pid of pids) {
    const result = killPid(pid, { demo: options.demo });
    if (result.ok) {
      const verb = options.demo ? '(demo) would kill' : 'killed';
      process.stdout.write(`${verb} pid ${pid} on :${port}\n`);
    } else {
      failures += 1;
      process.stderr.write(`could not kill pid ${pid}: ${result.error}\n`);
    }
  }
  if (failures > 0) process.exitCode = 1;
}

export async function main(argv) {
  const options = parseArgs(argv);

  if (options.help) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  if (options.version) {
    process.stdout.write(`${pkg.name} ${pkg.version}\n`);
    return;
  }
  if (options.error) {
    process.stderr.write(`portauthority: ${options.error}\n${HELP}\n`);
    process.exitCode = 1;
    return;
  }
  if (options.kill != null) {
    await handleKill(options);
    return;
  }

  const interactive =
    Boolean(process.stdout.isTTY && process.stdin.isTTY) && !options.once && !options.json;
  const color = supportsColor(process.stdout) && !options.noColor;
  const theme = createTheme(color);

  // One long-lived PowerShell host per run. The interactive view reuses it on
  // every refresh, so only the first scan pays the startup cost.
  const host = process.platform === 'win32' && !options.demo ? createPowerShellHost() : null;
  // Warm PowerShell up while netstat runs so startup overlaps with the scan.
  if (host) host.start().catch(() => {});
  const status = createStatus();
  const showScanning = !options.json && !options.demo && (interactive || process.stdout.isTTY);

  if (showScanning) status.show(theme.dim('Scanning ports…'));

  let data;
  try {
    data = await collect({ all: options.all, demo: options.demo, port: options.port, host });
  } catch (error) {
    status.clear();
    if (host) host.close();
    throw error;
  }
  status.clear();

  if (options.json) {
    if (host) host.close();
    process.stdout.write(`${JSON.stringify(toJson(data, options), null, 2)}\n`);
    return;
  }

  if (interactive) {
    try {
      await runTui({
        initial: data,
        interval: options.interval,
        all: options.all,
        demo: options.demo,
        demoKill: options.demo,
        host,
      });
    } finally {
      if (host) host.close();
    }
    return;
  }

  if (host) host.close();
  const width = process.stdout.columns || 100;
  process.stdout.write(`${renderTable(data, { color, width, theme })}\n`);
}
