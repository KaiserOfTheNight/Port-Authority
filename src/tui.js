import { spawn } from 'node:child_process';
import { createTheme } from './theme.js';
import { renderScreen } from './render.js';
import { collect as defaultCollect } from './collect.js';
import { killPid } from './kill.js';

/**
 * Interactive full-screen view. Deliberately dependency-free: raw stdin,
 * ANSI alternate screen, redraw on a timer or when input arrives.
 */
export async function runTui({
  initial,
  interval = 3000,
  all = false,
  demo = false,
  demoKill = false,
  host = null,
  collect = defaultCollect,
} = {}) {
  const out = process.stdout;
  const input = process.stdin;
  const theme = createTheme(true);

  const state = {
    entries: initial.entries,
    hidden: initial.hidden,
    total: initial.total,
    at: initial.at,
    selected: 0,
    offset: 0,
    showAll: Boolean(all),
    status: null,
    confirming: null,
    demo,
  };

  let busy = false;
  let closed = false;
  let ticker = null;
  let statusTimer = null;

  const size = () => ({
    width: Math.max(40, out.columns || 100),
    height: Math.max(12, out.rows || 30),
  });

  const draw = () => {
    if (closed) return;
    const { width, height } = size();
    out.write(`\x1b[H${renderScreen(state, { width, height, theme })}\x1b[J`);
  };

  const setStatus = (text, ttl = 2500) => {
    state.status = text;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      state.status = null;
      draw();
    }, ttl);
    draw();
  };

  const refresh = async ({ quiet = false } = {}) => {
    if (busy || closed) return;
    busy = true;
    const selected = state.entries[state.selected];
    const keepKey = selected ? `${selected.pid}:${selected.port}` : null;

    try {
      const data = await collect({ all: state.showAll, demo, host });
      state.entries = data.entries;
      state.hidden = data.hidden;
      state.total = data.total;
      state.at = data.at;
      if (keepKey) {
        const index = state.entries.findIndex((entry) => `${entry.pid}:${entry.port}` === keepKey);
        if (index >= 0) state.selected = index;
      }
      state.selected = Math.max(0, Math.min(state.selected, state.entries.length - 1));
      if (!quiet) setStatus(theme.gray('refreshed'));
    } catch (error) {
      setStatus(theme.red(`scan failed: ${error && error.message ? error.message : error}`));
    } finally {
      busy = false;
      draw();
    }
  };

  const move = (delta) => {
    if (state.entries.length === 0) return;
    state.selected = Math.max(0, Math.min(state.entries.length - 1, state.selected + delta));
    draw();
  };

  const killSelected = () => {
    const selected = state.entries[state.selected];
    if (!selected) return;
    if (selected.pid == null) {
      setStatus(theme.yellow('no pid available — try running with more permissions'));
      return;
    }
    state.confirming = {
      entry: selected,
      label: `${selected.framework || selected.process || 'process'} on :${selected.port} (pid ${selected.pid})`,
    };
    draw();
  };

  const doKill = () => {
    const target = state.confirming && state.confirming.entry;
    state.confirming = null;
    if (!target) return;

    const result = killPid(target.pid, { demo: demoKill });
    if (result.ok) {
      setStatus(theme.green(`✓ killed ${target.process || 'process'} on :${target.port}`));
    } else {
      setStatus(theme.red(`✗ ${result.error || 'could not kill process'}`));
    }
    refresh({ quiet: true });
  };

  const openSelected = () => {
    const selected = state.entries[state.selected];
    if (!selected) return;

    let host = 'localhost';
    if (selected.bind !== '*' && selected.bind !== 'local') {
      host = selected.addresses[0] || 'localhost';
      if (host.includes(':')) host = `[${host}]`;
    }
    const url = `http://${host}:${selected.port}`;

    const command =
      process.platform === 'win32'
        ? ['cmd.exe', ['/c', 'start', '', url]]
        : process.platform === 'darwin'
          ? ['open', [url]]
          : ['xdg-open', [url]];

    try {
      const child = spawn(command[0], command[1], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.on('error', () => {});
      child.unref();
      setStatus(theme.green(`opened ${url}`));
    } catch {
      setStatus(theme.red('could not open a browser'));
    }
  };

  const toggleAll = async () => {
    state.showAll = !state.showAll;
    state.selected = 0;
    state.offset = 0;
    await refresh({ quiet: true });
    setStatus(theme.dim(state.showAll ? 'showing background services' : 'showing app ports'));
  };

  const quit = () => {
    if (closed) return;
    closed = true;
    if (ticker) clearInterval(ticker);
    if (statusTimer) clearTimeout(statusTimer);
    input.removeListener('data', onKey);
    out.removeListener('resize', draw);
    process.removeListener('SIGINT', quit);
    process.removeListener('SIGTERM', quit);
    if (input.isTTY) input.setRawMode(false);
    input.pause();
    out.write('\x1b[?25h\x1b[?1049l');
    if (host) host.close();
    process.exit(0);
  };

  const onKey = (chunk) => {
    const key = chunk.toString('utf8');

    if (state.confirming) {
      if (key === 'y' || key === 'Y' || key === '\r' || key === '\n') {
        doKill();
      } else if (key === 'n' || key === 'N' || key === '\u001b') {
        state.confirming = null;
        draw();
      }
      return;
    }

    if (key === '\u0003' || key === 'q' || key === 'Q') return quit();
    if (key === '\u001b[A' || key === '\u001bOA' || key === '\u0000H') return move(-1);
    if (key === '\u001b[B' || key === '\u001bOB' || key === '\u0000P') return move(1);
    if (key === 'k' || key === 'K') return killSelected();
    if (key === 'o' || key === 'O') return openSelected();
    if (key === 'r' || key === 'R') return void refresh();
    if (key === 'a' || key === 'A') return void toggleAll();
  };

  out.write('\x1b[?1049h\x1b[?25l');
  if (input.isTTY) input.setRawMode(true);
  input.resume();
  input.setEncoding('utf8');
  input.on('data', onKey);
  out.on('resize', draw);
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  process.on('exit', () => {
    if (!closed) {
      try {
        out.write('\x1b[?25h\x1b[?1049l');
      } catch {
        /* ignore */
      }
    }
    if (host) host.close();
  });

  draw();
  ticker = setInterval(() => {
    if (!state.confirming && !busy) refresh({ quiet: true });
  }, interval);
}
