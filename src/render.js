import { clip, createTheme, fitAnsi, padTo } from './theme.js';

const DISPLAY = ['port', 'process', 'pid', 'project', 'branch', 'bind'];
const PRIORITY = ['port', 'process', 'project', 'branch', 'pid', 'bind'];
const TITLES = {
  port: 'PORT',
  process: 'PROCESS',
  pid: 'PID',
  project: 'PROJECT',
  branch: 'BRANCH',
  bind: 'BIND',
};
const WIDTHS = { port: 5, process: 15, pid: 6, project: 8, branch: 16, bind: 15 };
const GAP = 2;
const MARGIN = 2;
const GUTTER = 2;
const RIGHT = 2;
const BASE = MARGIN + GUTTER + RIGHT;

export function chooseColumns(available) {
  const chosen = new Set();
  let used = BASE;

  for (const key of PRIORITY) {
    const width = WIDTHS[key];
    const extra = chosen.size > 0 ? GAP : 0;
    if (used + width + extra <= available) {
      chosen.add(key);
      used += width + extra;
    }
  }

  const widths = { ...WIDTHS };
  if (chosen.has('project')) {
    const others = [...chosen].filter((key) => key !== 'project');
    const fixed = others.reduce((sum, key) => sum + WIDTHS[key], 0);
    const gaps = Math.max(0, chosen.size - 1) * GAP;
    const room = available - BASE - fixed - gaps;
    widths.project = Math.max(8, Math.min(40, room));
  }

  if (chosen.size === 0) chosen.add('port');
  return { columns: DISPLAY.filter((key) => chosen.has(key)), widths };
}

function cellValue(entry, key) {
  switch (key) {
    case 'port':
      return String(entry.port);
    case 'process':
      return entry.framework || entry.process || '?';
    case 'pid':
      return entry.pid == null ? '—' : String(entry.pid);
    case 'project':
      return entry.projectName || '—';
    case 'branch':
      return entry.branch || '—';
    case 'bind':
      return entry.bind || '*';
    default:
      return '';
  }
}

function kindColor(theme, kind) {
  switch (kind) {
    case 'web':
      return theme.cyan;
    case 'db':
      return theme.magenta;
    case 'runtime':
      return theme.green;
    case 'infra':
      return theme.blue;
    default:
      return theme.white;
  }
}

function alignOf(key) {
  return key === 'port' || key === 'pid' ? 'right' : 'left';
}

function headerLine(name, meta, width, theme) {
  const inner = width - MARGIN * 2;
  const gap = inner - name.length - meta.length;
  if (gap < 2) return `${' '.repeat(MARGIN)}${fitAnsi(theme.bold(name), inner)}`;
  return `${' '.repeat(MARGIN)}${theme.bold(name)}${' '.repeat(gap)}${theme.dim(meta)}`;
}

function rule(width, theme) {
  return `${' '.repeat(MARGIN)}${theme.gray('─'.repeat(Math.max(6, width - MARGIN * 2)))}`;
}

function headerCells(layout, theme) {
  return layout.columns
    .map((key) => {
      const width = layout.widths[key];
      return padTo(theme.dim(clip(TITLES[key], width)), width, alignOf(key));
    })
    .join(' '.repeat(GAP));
}

function renderEntryRow(entry, layout, theme, selected) {
  const cells = layout.columns.map((key) => {
    const width = layout.widths[key];
    const align = alignOf(key);
    const raw = clip(cellValue(entry, key), width);

    if (selected) return padTo(raw, width, align);

    let text = raw;
    if (entry.background) {
      text = theme.gray(raw);
    } else if (key === 'port') {
      text = theme.bold(raw);
    } else if (key === 'process') {
      text = kindColor(theme, entry.kind)(raw);
    } else if (key === 'pid') {
      text = theme.gray(raw);
    } else if (key === 'branch') {
      text = entry.branch ? theme.cyan(raw) : theme.gray(raw);
    } else if (key === 'bind') {
      text = entry.bind === '*' ? theme.yellow(raw) : theme.gray(raw);
    }

    return padTo(text, width, align);
  });

  const body = cells.join(' '.repeat(GAP));
  const prefix = `${' '.repeat(MARGIN)}${selected ? '▸ ' : '  '}`;
  return selected ? theme.inverse(prefix + body) : prefix + body;
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** Static table used for pipes, `--once`, screenshots and scripts. */
export function renderTable(data, { color = false, width = 100, theme = null } = {}) {
  const activeTheme = theme || createTheme(color);
  const layout = chooseColumns(width);
  const apps = data.entries.filter((entry) => !entry.background).length;

  const meta = [plural(apps, 'app')];
  if (data.hidden) meta.push(`${data.hidden} hidden`);
  meta.push(`${plural(data.total, 'socket')} listening`);
  if (data.demo) meta.push('demo');

  const lines = [];
  lines.push(headerLine('Port Authority', meta.join(' · '), width, activeTheme));
  lines.push(rule(width, activeTheme));
  lines.push(`${' '.repeat(MARGIN + GUTTER)}${headerCells(layout, activeTheme)}`);

  if (data.entries.length === 0) {
    lines.push(`${' '.repeat(MARGIN + GUTTER)}${activeTheme.dim('No listening ports found.')}`);
  } else {
    for (const entry of data.entries) {
      lines.push(renderEntryRow(entry, layout, activeTheme, false));
    }
  }

  lines.push(rule(width, activeTheme));
  const footer = data.hidden
    ? `${plural(data.hidden, 'background service')} hidden · use --all to include them`
    : `Scanned ${plural(data.total, 'listening socket')}.`;
  lines.push(`${' '.repeat(MARGIN)}${activeTheme.dim(footer)}`);

  return lines.map((line) => fitAnsi(line, width)).join('\n');
}

/** Full-screen view used by the interactive TUI. */
export function renderScreen(state, { width = 100, height = 30, theme }) {
  const layout = chooseColumns(width);
  const total = state.entries.length;
  const pageSize = Math.max(3, Math.min(60, height - 7));

  let offset = state.offset || 0;
  offset = Math.max(0, Math.min(offset, Math.max(0, total - pageSize)));
  if (state.selected < offset) offset = state.selected;
  if (state.selected >= offset + pageSize) offset = state.selected - pageSize + 1;
  offset = Math.max(0, Math.min(offset, Math.max(0, total - pageSize)));

  const apps = state.entries.filter((entry) => !entry.background).length;
  const meta = [plural(apps, 'app')];
  if (state.showAll) meta.push(`${total - apps} background`);
  else if (state.hidden) meta.push(`${state.hidden} hidden`);
  meta.push(`${plural(state.total, 'socket')} listening`);
  if (state.demo) meta.push('demo');
  if (total > pageSize) meta.push(`${offset + 1}–${Math.min(total, offset + pageSize)}/${total}`);

  const lines = [];
  lines.push(headerLine('Port Authority', meta.join(' · '), width, theme));
  lines.push(rule(width, theme));
  lines.push(`${' '.repeat(MARGIN + GUTTER)}${headerCells(layout, theme)}`);

  if (total === 0) {
    const message = state.showAll
      ? 'No listening ports found.'
      : 'No app ports right now. Press a to show background services.';
    lines.push(`${' '.repeat(MARGIN + GUTTER)}${theme.dim(message)}`);
  } else {
    for (let index = offset; index < Math.min(total, offset + pageSize); index += 1) {
      lines.push(renderEntryRow(state.entries[index], layout, theme, index === state.selected));
    }
  }

  // Keep a full page fixed while scrolling, but don't pad tiny lists out to
  // the bottom of the terminal.
  const filled = Math.min(total, pageSize);
  while (lines.length < 3 + filled) lines.push('');

  lines.push(rule(width, theme));

  if (state.status) {
    lines.push(`${' '.repeat(MARGIN)}${fitAnsi(state.status, width - MARGIN * 2)}`);
  } else if (state.confirming) {
    lines.push(
      `${' '.repeat(MARGIN)}${theme.yellow(`Kill ${state.confirming.label}?`)}${theme.dim('  y / n')}`,
    );
  } else {
    const selected = state.entries[state.selected];
    let detail = theme.dim('Nothing selected.');
    if (selected) {
      const parts = [];
      if (selected.framework) parts.push(theme.bold(selected.framework));
      if (selected.project) parts.push(theme.dim(selected.project));
      if (selected.command) parts.push(theme.gray(redact(selected.command)));
      if (parts.length) detail = parts.join(theme.dim('  ·  '));
    }
    lines.push(`${' '.repeat(MARGIN)}${fitAnsi(detail, width - MARGIN * 2)}`);
  }

  const hints = state.confirming
    ? ['y kill', 'n cancel']
    : ['↑↓ move', 'k kill', 'o open', 'r refresh', state.showAll ? 'a apps' : 'a all', 'q quit'];
  lines.push(`${' '.repeat(MARGIN)}${theme.dim(hints.join('   '))}`);

  return lines.map((line) => fitAnsi(line, width)).join('\n');
}

/** Hide common secret-looking flags before printing a command line. */
export function redact(command) {
  return String(command).replace(
    /((?:--?)?(?:api[-_]?key|token|secret|password|passwd|pass|auth)[=:\s]+)(?:"[^"]*"|'[^']*'|[^\s"']+)/gi,
    '$1***',
  );
}
