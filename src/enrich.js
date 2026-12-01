import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Project detection, framework naming and background filtering.
 *
 * Everything here is best-effort and cheap: a scan can run every few seconds
 * in the TUI, so we cache directory lookups and resolve `node_modules/...`
 * paths by containment instead of walking to the filesystem root.
 */

const MANIFESTS = [
  'package.json',
  'pyproject.toml',
  'setup.py',
  'setup.cfg',
  'Cargo.toml',
  'go.mod',
  'Gemfile',
  'composer.json',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'deno.json',
  'deno.jsonc',
  'mix.exs',
  'Package.swift',
  'pubspec.yaml',
  'requirements.txt',
];

const PROJECT_MARKERS = ['.git', '.hg', '.svn'];
const NOISE = new Set([
  'node_modules',
  'site-packages',
  'dist-packages',
  '.pnpm-store',
  'bower_components',
  '.venv',
  'venv',
  '.tox',
  '.nox',
]);

const MAX_DEPTH = 12;
const CACHE_LIMIT = 4096;

const dirCache = new Map();
const projectCache = new Map();
const depsCache = new Map();

let homeDir = null;
try {
  homeDir = os.homedir();
} catch {
  homeDir = null;
}

function remember(map, key, value) {
  if (map.size >= CACHE_LIMIT) map.clear();
  map.set(key, value);
  return value;
}

export function cleanName(name) {
  let value = String(name == null ? '' : name).trim();
  value = value.replace(/\.exe$/i, '');
  if (/^python[\d.]*$/i.test(value)) return 'python';
  if (/^node(js)?$/i.test(value)) return 'node';
  if (/^ruby[\d.]*$/i.test(value)) return 'ruby';
  return value;
}

function isInsideNoise(dir) {
  return dir.split(/[\\/]+/).some((part) => NOISE.has(part.toLowerCase()));
}

/**
 * A directory is a project when it has a known manifest, a VCS marker, or a
 * .NET project file. One readdir is much cheaper than 20 existence checks.
 */
export function hasManifest(dir) {
  if (dirCache.has(dir)) return dirCache.get(dir);

  let found = false;
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    const names = new Set(entries.map((entry) => entry.name));
    found =
      MANIFESTS.some((name) => names.has(name)) ||
      PROJECT_MARKERS.some((name) => names.has(name)) ||
      entries.some((entry) => entry.isFile() && /\.(csproj|sln|fsproj|vbproj)$/i.test(entry.name));
  } catch {
    found = false;
  }

  return remember(dirCache, dir, found);
}

function isBoundary(dir) {
  if (!dir) return true;
  if (dir === path.parse(dir).root) return true;
  if (homeDir && dir === homeDir) return true;
  return false;
}

/**
 * `C:\code\app\node_modules\next\dist\bin\next` -> `C:\code\app`
 * `~/code/api/.venv/lib/python3/site-packages` -> `~/code/api`
 *
 * This is the fastest and most reliable project signal for dev servers, which
 * almost always run out of a dependency directory.
 */
export function projectFromContainment(start) {
  if (!start) return null;

  let resolved;
  try {
    resolved = path.resolve(String(start));
  } catch {
    return null;
  }

  const parts = resolved.split(/[\\/]+/);
  let index = -1;
  for (let i = 0; i < parts.length; i += 1) {
    if (NOISE.has(parts[i].toLowerCase())) {
      index = i;
      break;
    }
  }
  if (index <= 0) return null;

  const root = parts.slice(0, index).join(path.sep);
  return root || null;
}

/** Walk up from a file or directory until we find a project root. */
export function findProject(start) {
  if (!start) return null;
  if (projectCache.has(start)) return projectCache.get(start);

  let dir;
  try {
    dir = path.resolve(String(start));
  } catch {
    return null;
  }

  try {
    const stat = statSync(dir);
    if (stat.isFile()) dir = path.dirname(dir);
  } catch {
    // Path no longer exists (process exited, container mount, ...). Walk from
    // its parent so a deleted entry inside a project is still attributable.
    dir = path.dirname(dir);
  }

  const contained = projectFromContainment(dir);
  if (contained) {
    if (hasManifest(contained)) return remember(projectCache, start, contained);
    dir = contained;
  }

  let result = null;
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    if (isBoundary(dir)) break;
    if (!isInsideNoise(dir) && hasManifest(dir)) {
      result = dir;
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return remember(projectCache, start, result);
}

export function projectName(dir) {
  if (!dir) return null;
  try {
    const raw = readFileSync(path.join(dir, 'package.json'), 'utf8');
    const pkg = JSON.parse(raw);
    if (typeof pkg.name === 'string' && pkg.name.trim()) return pkg.name.trim();
  } catch {
    /* not a node project, or unreadable */
  }
  return path.basename(dir) || null;
}

function readHead(gitDir) {
  let raw = null;
  try {
    raw = readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
  } catch {
    raw = null;
  }

  if (!raw) {
    // Linked worktree: HEAD may live in the common dir.
    try {
      const common = readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim();
      raw = readFileSync(path.join(path.resolve(gitDir, common), 'HEAD'), 'utf8').trim();
    } catch {
      return null;
    }
  }

  const branch = raw.match(/^ref:\s*refs\/heads\/(.+)$/);
  if (branch) return branch[1].trim();
  if (/^[0-9a-f]{7,40}$/i.test(raw)) return raw.slice(0, 7);
  return null;
}

export function gitBranch(startDir) {
  if (!startDir) return null;

  let dir;
  try {
    dir = path.resolve(String(startDir));
  } catch {
    return null;
  }

  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    const dotGit = path.join(dir, '.git');
    if (existsSync(dotGit)) {
      let gitDir = dotGit;
      try {
        if (statSync(dotGit).isFile()) {
          const text = readFileSync(dotGit, 'utf8');
          const match = text.match(/^gitdir:\s*(.+)$/m);
          if (!match) return null;
          gitDir = path.resolve(dir, match[1].trim());
        }
      } catch {
        return null;
      }
      return readHead(gitDir);
    }

    if (isBoundary(dir)) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return null;
}

export function tokenizeCommand(command) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = re.exec(String(command || '')))) {
    tokens.push(match[1] ?? match[2] ?? match[3]);
  }
  return tokens;
}

function looksLikePath(token) {
  if (!token || token.length > 4096) return false;
  if (token.startsWith('-')) return false;
  if (/^[a-z]+:\/\//i.test(token)) return false;
  return /[\\/]/.test(token);
}

/**
 * Find the project behind a process. Command-line paths are resolved relative
 * to the process cwd when we have one (Linux/macOS); Windows gives us the
 * command line only, which still contains `node_modules/...` for most servers.
 */
export function deriveProject(entry) {
  const candidates = [];
  const seen = new Set();
  const add = (value, base) => {
    if (!value) return;
    let candidate = String(value);
    if (base && !path.isAbsolute(candidate)) {
      try {
        candidate = path.resolve(base, candidate);
      } catch {
        return;
      }
    }
    if (seen.has(candidate)) return;
    seen.add(candidate);
    candidates.push(candidate);
  };

  add(entry.cwd);
  add(entry.exe);
  for (const token of tokenizeCommand(entry.command)) {
    if (!looksLikePath(token)) continue;
    add(token, entry.cwd || entry.project);
  }

  for (const candidate of candidates) {
    const dir = findProject(candidate);
    if (dir) return dir;
  }
  return null;
}

/* --------------------------- framework naming --------------------------- */

const PROCESS_FRAMEWORKS = [
  [/^nginx$/, 'nginx'],
  [/^caddy$/, 'caddy'],
  [/^(httpd|apache2?)$/, 'apache'],
  [/^(traefik|traefik\.exe)$/, 'traefik'],
  [/^(postgres|postmaster)$/, 'postgres'],
  [/^mariadbd?$/, 'mariadb'],
  [/^(mysqld|mysql)$/, 'mysql'],
  [/^(redis-server|redis)$/, 'redis'],
  [/^mongod$/, 'mongo'],
  [/^elasticsearch$/, 'elastic'],
  [/^clickhouse(-server)?$/, 'clickhouse'],
  [/^(docker-proxy|dockerd)$/, 'docker'],
  [/^ollama$/, 'ollama'],
  [/^jupyter(-[a-z]+)?$/, 'jupyter'],
  [/^(uvicorn|gunicorn|daphne|hypercorn)$/, 'uvicorn'],
  [/^streamlit$/, 'streamlit'],
];

// Only these runtimes get to "claim" an app framework from their command line.
// This is what stops VS Code's `Code.exe --type=utility node.mojom...` from
// being labelled as a Node app.
const RUNTIME_FAMILIES = [
  [/^node(js)?$/, 'node'],
  [/^bun$/, 'bun'],
  [/^deno$/, 'deno'],
  [/^python[\d.]*$/, 'python'],
  [/^pypy[\d.]*$/, 'python'],
  [/^ruby[\d.]*$/, 'ruby'],
  [/^php[\d.]*(-fpm)?$/, 'php'],
  [/^java$/, 'java'],
  [/^dotnet$/, 'dotnet'],
];

const NODE_FRAMEWORKS = [
  [/\bnext(-server)?\b/, 'next'],
  [/\bnuxt\b/, 'nuxt'],
  [/\bsvelte-?kit\b/, 'sveltekit'],
  [/\bastro\b/, 'astro'],
  [/\bremix\b/, 'remix'],
  [/\bgatsby\b/, 'gatsby'],
  [/\bnest(js)?\b/, 'nest'],
  [/\bexpress\b/, 'express'],
  [/\bfastify\b/, 'fastify'],
  [/\bhono\b/, 'hono'],
  [/\bkoa\b/, 'koa'],
  [/\bwebpack(-dev-server)?\b/, 'webpack'],
  [/\bvite\b/, 'vite'],
  [/\bparcel\b/, 'parcel'],
  [/\bng serve\b|\bangular\b/, 'angular'],
];

const PYTHON_FRAMEWORKS = [
  [/\buvicorn\b/, 'uvicorn'],
  [/\bgunicorn\b/, 'gunicorn'],
  [/\bmanage\.py\b.*\brunserver\b|\bdjango\b/, 'django'],
  [/\bflask\b/, 'flask'],
  [/\bfastapi\b/, 'fastapi'],
  [/\bstreamlit\b/, 'streamlit'],
  [/\bjupyter\b/, 'jupyter'],
  [/\bcelery\b/, 'celery'],
];

const RUBY_FRAMEWORKS = [
  [/\brails\b|\bpuma\b|\bunicorn\b/, 'rails'],
  [/\bsidekiq\b/, 'sidekiq'],
];

const BUN_FRAMEWORKS = [
  [/\bbun\b.*\bserve\b/, 'bun'],
  [/\bhono\b/, 'hono'],
  [/\belysia\b/, 'elysia'],
];

const JAVA_FRAMEWORKS = [[/\bspring(-boot)?\b|\bspringframework\b/, 'spring']];

function runtimeFamily(name) {
  if (!name) return null;
  for (const [pattern, family] of RUNTIME_FAMILIES) {
    if (pattern.test(name)) return family;
  }
  return null;
}

function matchRules(rules, haystack) {
  for (const [pattern, label] of rules) {
    if (pattern.test(haystack)) return label;
  }
  return null;
}

/**
 * Name the thing listening on a port. Detection is gated on the process family
 * so unrelated arguments cannot spoof a framework.
 */
export function detectFramework(processName, command, exe = null) {
  const name = cleanName(processName).toLowerCase();
  const exeName = exe ? path.basename(String(exe)).replace(/\.exe$/i, '').toLowerCase() : '';
  const cmd = String(command || '').toLowerCase();

  for (const [pattern, label] of PROCESS_FRAMEWORKS) {
    if (pattern.test(name) || pattern.test(exeName)) return label;
  }

  const family = runtimeFamily(name) || runtimeFamily(exeName);
  if (!family) return null;

  if (family === 'node') return matchRules(NODE_FRAMEWORKS, cmd) || 'node';
  if (family === 'python') return matchRules(PYTHON_FRAMEWORKS, cmd) || 'python';
  if (family === 'ruby') return matchRules(RUBY_FRAMEWORKS, cmd) || 'ruby';
  if (family === 'bun') return matchRules(BUN_FRAMEWORKS, cmd) || 'bun';
  if (family === 'deno') return 'deno';
  if (family === 'php') return 'php';
  if (family === 'java') return matchRules(JAVA_FRAMEWORKS, cmd) || 'java';
  if (family === 'dotnet') return 'dotnet';
  return null;
}

/** Read a package.json once and remember its dependency names. */
function dependenciesOf(dir) {
  if (depsCache.has(dir)) return depsCache.get(dir);

  const names = new Set();
  try {
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const group = pkg && pkg[field];
      if (group && typeof group === 'object') {
        for (const dependency of Object.keys(group)) names.add(dependency);
      }
    }
  } catch {
    /* not a node project */
  }

  return remember(depsCache, dir, names);
}

// Server frameworks first, bundlers last: a full-stack app that depends on
// both Next and Vite should be reported as Next.
const DEP_FRAMEWORKS = [
  ['next', 'next'],
  ['nuxt', 'nuxt'],
  ['@sveltejs/kit', 'sveltekit'],
  ['astro', 'astro'],
  ['@remix-run/dev', 'remix'],
  ['gatsby', 'gatsby'],
  ['@nestjs/core', 'nest'],
  ['express', 'express'],
  ['fastify', 'fastify'],
  ['hono', 'hono'],
  ['koa', 'koa'],
  ['@angular/core', 'angular'],
  ['vite', 'vite'],
  ['webpack', 'webpack'],
  ['parcel', 'parcel'],
];

export function frameworkFromProject(dir) {
  if (!dir) return null;
  const deps = dependenciesOf(dir);
  if (deps.size === 0) return null;
  for (const [dependency, label] of DEP_FRAMEWORKS) {
    if (deps.has(dependency)) return label;
  }
  return null;
}

const KINDS = {
  db: new Set(['postgres', 'mariadb', 'mysql', 'redis', 'mongo', 'elastic', 'clickhouse', 'sqlserver']),
  web: new Set([
    'next', 'nuxt', 'sveltekit', 'astro', 'remix', 'gatsby', 'vite', 'webpack', 'parcel',
    'angular', 'express', 'fastify', 'hono', 'koa', 'nest', 'django', 'flask', 'uvicorn',
    'gunicorn', 'fastapi', 'streamlit', 'jupyter', 'rails', 'php', 'spring', 'elysia', 'sidekiq',
  ]),
  runtime: new Set(['node', 'python', 'deno', 'bun', 'ruby', 'go', 'java', 'dotnet']),
  infra: new Set(['docker', 'ollama', 'traefik', 'nginx', 'caddy', 'apache']),
};

export function kindFor(framework, processName) {
  const label = framework || cleanName(processName).toLowerCase();
  for (const [kind, labels] of Object.entries(KINDS)) {
    if (labels.has(label)) return kind;
  }
  return 'other';
}

// System services plus desktop apps (editors, terminals, chat, browsers) that
// open sockets for their own IPC and are almost never what you're looking for.
const WINDOWS_BACKGROUND = new RegExp(
  `^(${[
    'system', 'registry', 'smss', 'csrss', 'wininit', 'winlogon', 'services', 'lsass', 'svchost',
    'spoolsv', 'fontdrvhost', 'dwm', 'taskhostw', 'sihost', 'ctfmon', 'runtimebroker',
    'shellexperiencehost', 'startmenuexperiencehost', 'textinputhost', 'backgroundtaskhost',
    'applicationframehost', 'lockapp', 'searchindexer', 'searchprotocolhost', 'searchfilterhost',
    'wudfhost', 'securityhealthservice', 'msmpeng', 'nissrv', 'mpdefendercoreservice',
    'onedrive\\.sync\\.service', 'jhi_service', 'ipf_helper', 'laiso', 'dllhost', 'wmiprvse',
    'sppsvc', 'trustedinstaller', 'vmtoolsd', 'vgauthservice', 'audiodg', 'wpnservice',
    'wpnuserservice', 'widgets', 'widgetservice', 'phoneexperiencehost', 'yourphone', 'gamebar',
    'gamebarftserver',
    'code', 'code - insiders', 'cursor', 'windsurf', 'opencode', 'zed', 'sublime_text', 'atom',
    'idea64', 'idea', 'webstorm64', 'webstorm', 'pycharm64', 'pycharm', 'goland64', 'goland',
    'rider64', 'rider', 'clion64', 'clion', 'phpstorm64', 'phpstorm', 'datagrip64', 'datagrip',
    'devenv', 'fleet', 'nova', 'windowsterminal', 'windows terminal', 'openconsole', 'conhost',
    'powershell', 'pwsh', 'cmd', 'bash', 'wsl', 'wslhost', 'docker desktop', 'com\\.docker\\.backend',
    'com\\.docker\\.build', 'githubdesktop', 'gitkraken', 'sourcetree', 'figma', 'notion', 'slack',
    'discord', 'spotify', 'steam', 'steamwebhelper', 'ollama app', 'ollama_llama_server',
  ].join('|')})$`,
  'i',
);

const UNIX_BACKGROUND = new RegExp(
  `^(${[
    'launchd', 'systemd', 'systemd-resolve', 'systemd-network', 'systemd-logind',
    'systemd-journald', 'sshd', 'rpcbind', 'cupsd', 'avahi-daemon', 'dbus-daemon', 'dnsmasq',
    'networkmanager', 'chronyd', 'mdnsresponder', 'controlce', 'rapportd', 'bluetoothd',
    'krb5kdc', 'inetd', 'xinetd', 'rpc\\.statd', 'rpc\\.mountd', 'windowserver', 'loginwindow',
    'finder', 'dock', 'spotlight', 'mds', 'mdworker', 'sharingd', 'airportd', 'cloudd',
    'nsurlsessiond', 'useractivityd', 'powerd', 'configd', 'syslogd', 'google chrome',
    'google', 'chrome', 'chromium', 'firefox', 'safari', 'code helper', 'electron', 'figma',
    'notion', 'slack', 'discord', 'spotify',
  ].join('|')})$`,
  'i',
);

export function isBackground(entry) {
  if (entry.pid != null && entry.pid <= 4) return true;
  if (entry.background) return true;

  const name = cleanName(entry.process);
  if (!name) return false;
  // Real servers and databases are never hidden by name.
  if (kindFor(entry.framework, name) !== 'other') return false;

  if (process.platform === 'win32') return WINDOWS_BACKGROUND.test(name);
  return UNIX_BACKGROUND.test(name);
}

function bindOf(addresses) {
  const list = [...addresses];
  if (list.length === 0) return '*';
  if (list.some((address) => address === '0.0.0.0' || address === '::' || address === '*' || address === '[::]')) {
    return '*';
  }
  if (
    list.every(
      (address) =>
        address === '127.0.0.1' ||
        address === '::1' ||
        address === 'localhost' ||
        address.startsWith('127.'),
    )
  ) {
    return 'local';
  }
  return list[0];
}

const RUNTIME_LABELS = new Set(['node', 'python', 'ruby', 'php', 'bun', 'deno', 'java', 'dotnet', 'go']);

/** Merge raw socket rows into one entry per pid+port and enrich them. */
export function normalize(raw, { all = false, port = null } = {}) {
  const grouped = new Map();

  for (const row of raw) {
    if (!row || !row.port) continue;
    if (port != null && row.port !== port) continue;

    const key = `${row.pid == null ? '?' : row.pid}:${row.port}`;
    let item = grouped.get(key);
    if (!item) {
      item = {
        port: row.port,
        protocol: row.protocol || 'tcp',
        pid: row.pid == null ? null : row.pid,
        addresses: new Set(),
        processes: new Set(),
        commands: [],
        exes: [],
        cwds: [],
      };
      grouped.set(key, item);
    }

    if (row.address) item.addresses.add(row.address);
    if (row.process) item.processes.add(cleanName(row.process));
    if (row.command) item.commands.push(row.command);
    if (row.exe) item.exes.push(row.exe);
    if (row.cwd) item.cwds.push(row.cwd);
  }

  const entries = [];
  for (const item of grouped.values()) {
    const processName = item.processes.values().next().value || null;
    const command = item.commands[0] || null;
    const exe = item.exes[0] || null;
    const cwd = item.cwds[0] || null;

    let framework = detectFramework(processName, command, exe);
    const project = deriveProject({ cwd, exe, command });

    // A plain `node`/`python` server inherits its framework from the project
    // it belongs to (e.g. a Node server in a Next.js app).
    if (project && (!framework || RUNTIME_LABELS.has(framework))) {
      framework = frameworkFromProject(project) || framework;
    }

    const entry = {
      port: item.port,
      protocol: item.protocol,
      pid: item.pid,
      process: processName,
      framework,
      kind: kindFor(framework, processName),
      command,
      project,
      projectName: project ? projectName(project) : null,
      branch: project ? gitBranch(project) : null,
      addresses: [...item.addresses],
      bind: bindOf(item.addresses),
      background: false,
    };
    entry.background = isBackground(entry);
    entries.push(entry);
  }

  entries.sort((a, b) => {
    if (a.background !== b.background) return a.background ? 1 : -1;
    if (a.port !== b.port) return a.port - b.port;
    return String(a.process || '').localeCompare(String(b.process || ''));
  });

  const visible = all ? entries : entries.filter((entry) => !entry.background);
  return {
    entries: visible,
    hidden: entries.length - visible.length,
    total: entries.length,
    at: Date.now(),
  };
}
