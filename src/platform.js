import { spawnSync } from 'node:child_process';
import { readFileSync, readlinkSync } from 'node:fs';
import { cleanName } from './enrich.js';
import {
  parseLsof,
  parseLsofCwd,
  parseNetstat,
  parsePs,
  parseSs,
  parseTasklist,
} from './parse.js';

function run(command, args, options = {}) {
  try {
    return spawnSync(command, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 20000,
      maxBuffer: 32 * 1024 * 1024,
      ...options,
    });
  } catch (error) {
    return { status: -1, stdout: '', stderr: String(error && error.message) };
  }
}

/* ------------------------------- Windows -------------------------------- */

// Command lines do not change while a process lives, so remember them by pid.
// This makes every refresh after the first one essentially netstat-only.
const processCache = new Map();

async function queryProcesses(host, pids) {
  const map = new Map();
  if (pids.length === 0) return map;

  const filter = pids.map((pid) => `ProcessId=${pid}`).join(' or ');
  const script = [
    `$items = @(Get-CimInstance Win32_Process -Filter '${filter}' | ForEach-Object {`,
    '[pscustomobject]@{ id=[int]$_.ProcessId; name=[string]$_.Name; cmd=[string]$_.CommandLine; exe=[string]$_.ExecutablePath; ppid=[int]$_.ParentProcessId }',
    '})',
    'ConvertTo-Json -InputObject $items -Compress -Depth 4',
  ].join('; ');

  const text = (await host.query(script)).replace(/^\uFEFF/, '').trim();
  if (!text) return map;

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return map;
  }

  const list = Array.isArray(data) ? data : data ? [data] : [];
  for (const item of list) {
    const id = Number(item.id);
    if (!Number.isInteger(id)) continue;
    map.set(id, {
      name: cleanName(item.name),
      cmd: item.cmd || null,
      exe: item.exe || null,
      ppid: Number.isInteger(Number(item.ppid)) ? Number(item.ppid) : null,
    });
  }
  return map;
}

async function attachWindowsProcesses(host, rows) {
  const pids = [...new Set(rows.map((row) => row.pid).filter((pid) => Number.isInteger(pid) && pid > 0))];
  if (pids.length === 0) return;

  const missing = pids.filter((pid) => !processCache.has(pid));
  if (missing.length > 0) {
    const fetched = await queryProcesses(host, missing);
    for (const [pid, info] of fetched) processCache.set(pid, info);
    // Remember misses too, so a permission-denied pid is not queried every tick.
    for (const pid of missing) {
      if (!fetched.has(pid)) processCache.set(pid, { name: null, cmd: null, exe: null, ppid: null });
    }
  }

  const current = new Set(pids);
  for (const pid of processCache.keys()) {
    if (!current.has(pid)) processCache.delete(pid);
  }

  for (const row of rows) {
    const info = processCache.get(row.pid);
    if (!info) continue;
    if (info.name) row.process = info.name;
    if (info.cmd) row.command = info.cmd;
    if (info.exe) row.exe = info.exe;
    if (info.ppid != null) row.ppid = info.ppid;
  }
}

export async function collectWindows(host, { fast = false } = {}) {
  const net = run('netstat', ['-ano', '-p', 'tcp']);
  const rows = net.stdout ? parseNetstat(net.stdout) : [];
  if (rows.length === 0 || fast) return rows;

  try {
    await attachWindowsProcesses(host, rows);
  } catch {
    // PowerShell unavailable: tasklist still gives us names (slow, but a fallback).
    const fallback = run('tasklist', ['/fo', 'csv', '/nh']);
    const names = parseTasklist(fallback.stdout || '');
    for (const row of rows) {
      const name = names.get(row.pid);
      if (name) row.process = cleanName(name);
    }
  }

  return rows;
}

/* -------------------------------- Linux --------------------------------- */

function readProcInfo(pid, cache) {
  if (cache.has(pid)) return cache.get(pid);

  let processName = null;
  let command = null;
  let cwd = null;

  try {
    processName = readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
  } catch {
    processName = null;
  }
  try {
    command = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).join(' ') || null;
  } catch {
    command = null;
  }
  try {
    cwd = readlinkSync(`/proc/${pid}/cwd`);
  } catch {
    cwd = null;
  }

  const info = { process: processName, command, cwd };
  cache.set(pid, info);
  return info;
}

export function collectLinux() {
  let rows = [];

  let ss = run('ss', ['-tlnpH']);
  if (ss.status !== 0 || !ss.stdout) ss = run('ss', ['-tlnp']);
  if (ss.stdout) rows = parseSs(ss.stdout);

  if (rows.length === 0) {
    const lsof = run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn']);
    if (lsof.stdout) rows = parseLsof(lsof.stdout);
  }

  const cache = new Map();
  for (const row of rows) {
    if (row.pid == null) continue;
    const info = readProcInfo(row.pid, cache);
    if (info.process) row.process = row.process || info.process;
    if (info.command) row.command = row.command || info.command;
    if (info.cwd) row.cwd = row.cwd || info.cwd;
  }
  return rows;
}

/* -------------------------------- macOS --------------------------------- */

export function collectDarwin() {
  const lsof = run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn']);
  const rows = lsof.stdout ? parseLsof(lsof.stdout) : [];
  if (rows.length === 0) return rows;

  const pids = [...new Set(rows.map((row) => row.pid).filter(Boolean))];
  if (pids.length === 0) return rows;

  const cwdMap = new Map();
  const cwdResult = run('lsof', ['-a', '-d', 'cwd', '-Fpn', '-p', pids.join(',')]);
  if (cwdResult.stdout) {
    for (const [pid, dir] of parseLsofCwd(cwdResult.stdout)) cwdMap.set(pid, dir);
  }

  const commandMap = new Map();
  const psResult = run('ps', ['-p', pids.join(','), '-o', 'pid=,command=']);
  if (psResult.stdout) {
    for (const [pid, command] of parsePs(psResult.stdout)) commandMap.set(pid, command);
  }

  for (const row of rows) {
    if (row.pid == null) continue;
    if (cwdMap.has(row.pid)) row.cwd = cwdMap.get(row.pid);
    if (commandMap.has(row.pid)) row.command = commandMap.get(row.pid);
  }
  return rows;
}
