/**
 * Pure parsers. These never touch the machine directly, which keeps them
 * easy to test with fixtures from every supported platform.
 */

/** Split "host:port", "[::1]:port" or "*:port". Returns null when it isn't one. */
export function splitHostPort(value) {
  if (value == null) return null;
  let text = String(value).trim();
  if (!text) return null;

  // Strip a zone identifier, e.g. 127.0.0.53%lo
  text = text.replace(/%[a-zA-Z0-9_.-]+/, '');

  if (text === '*') return { address: '*', port: 0 };

  const bracket = text.match(/^\[([^\]]+)\]:(\d+)$/);
  if (bracket) return { address: bracket[1], port: Number(bracket[2]) };

  const index = text.lastIndexOf(':');
  if (index < 0) return null;

  const portText = text.slice(index + 1);
  if (!/^\d+$/.test(portText)) return null;

  return {
    address: text.slice(0, index) || '*',
    port: Number(portText),
  };
}

const WILDCARD_FOREIGN = /^(?:0\.0\.0\.0:0|\[::\]:0|\[::\]:\*|\*:\*|0\.0\.0\.0:\*)$/;

/** Parse `netstat -ano` output (Windows). Listening TCP sockets only. */
export function parseNetstat(text) {
  const rows = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !/^tcp\b/i.test(line)) continue;

    const parts = line.split(/\s+/);
    if (parts.length < 4) continue;

    const pidText = parts[parts.length - 1];
    if (!/^\d+$/.test(pidText)) continue;

    const local = parts[1];
    const foreign = parts[2];
    if (!WILDCARD_FOREIGN.test(foreign)) continue;

    const hostPort = splitHostPort(local);
    if (!hostPort || !hostPort.port) continue;

    rows.push({
      protocol: 'tcp',
      address: hostPort.address,
      port: hostPort.port,
      pid: Number(pidText),
      process: null,
    });
  }
  return rows;
}

/** Parse `ss -tlnp` output (Linux). */
export function parseSs(text) {
  const rows = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const parts = line.split(/\s+/);
    if (parts.length < 4) continue;
    if (parts[0].toUpperCase() !== 'LISTEN') continue;

    const hostPort = splitHostPort(parts[3]);
    if (!hostPort || !hostPort.port) continue;

    const owners = [];
    const ownerRe = /\(\("([^"]+)",pid=(\d+)/g;
    let match;
    while ((match = ownerRe.exec(line))) {
      owners.push({ process: match[1], pid: Number(match[2]) });
    }
    if (owners.length === 0) owners.push({ process: null, pid: null });

    for (const owner of owners) {
      rows.push({
        protocol: 'tcp',
        address: hostPort.address,
        port: hostPort.port,
        pid: owner.pid,
        process: owner.process,
      });
    }
  }
  return rows;
}

/** Parse `lsof -nP -iTCP -sTCP:LISTEN -Fpcn` output (macOS / fallback). */
export function parseLsof(text) {
  const groups = [];
  let current = null;

  for (const rawLine of String(text).split(/\r?\n/)) {
    if (!rawLine) continue;
    const tag = rawLine[0];
    const value = rawLine.slice(1);

    if (tag === 'p') {
      current = { pid: Number(value) || null, process: null, names: [] };
      groups.push(current);
      continue;
    }
    if (!current) continue;
    if (tag === 'c') current.process = value;
    else if (tag === 'n') current.names.push(value);
  }

  const rows = [];
  for (const group of groups) {
    for (const name of group.names) {
      if (name.includes('->')) continue;
      const hostPort = splitHostPort(name);
      if (!hostPort || !hostPort.port) continue;
      rows.push({
        protocol: 'tcp',
        address: hostPort.address,
        port: hostPort.port,
        pid: group.pid,
        process: group.process,
      });
    }
  }
  return rows;
}

/** Parse `lsof -a -d cwd -Fpn` output into pid -> cwd. */
export function parseLsofCwd(text) {
  const map = new Map();
  let pid = null;
  for (const rawLine of String(text).split(/\r?\n/)) {
    if (!rawLine) continue;
    if (rawLine[0] === 'p') {
      pid = Number(rawLine.slice(1)) || null;
    } else if (rawLine[0] === 'n' && pid) {
      map.set(pid, rawLine.slice(1));
    }
  }
  return map;
}

/** Parse `ps -o pid=,command=` output into pid -> command. */
export function parsePs(text) {
  const map = new Map();
  for (const rawLine of String(text).split(/\r?\n/)) {
    const match = rawLine.match(/^\s*(\d+)\s+(.*)$/);
    if (match) map.set(Number(match[1]), match[2]);
  }
  return map;
}

/** Parse `tasklist /fo csv /nh` output into pid -> image name. */
export function parseTasklist(text) {
  const map = new Map();
  for (const rawLine of String(text).split(/\r?\n/)) {
    const match = rawLine.match(/^"((?:[^"]|"")*)","(\d+)"/);
    if (match) map.set(Number(match[2]), match[1]);
  }
  return map;
}
