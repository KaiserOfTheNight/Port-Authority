import { spawnSync } from 'node:child_process';

/**
 * Kill a process by pid. Refuses to touch pid 0/1 or itself.
 * On Unix we send SIGKILL by default because dev servers often ignore SIGTERM.
 */
export function killPid(pid, { force = true, demo = false } = {}) {
  const id = Number(pid);
  if (!Number.isInteger(id) || id <= 1 || id === process.pid) {
    return { pid: id, ok: false, error: 'refusing to kill this pid' };
  }
  if (demo) return { pid: id, ok: true, demo: true };

  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/PID', String(id), '/T', '/F'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
    });
    if (result.status === 0) return { pid: id, ok: true };
    return {
      pid: id,
      ok: false,
      error: ((result.stderr || '') + (result.stdout || '')).trim() || 'taskkill failed',
    };
  }

  try {
    process.kill(id, force ? 'SIGKILL' : 'SIGTERM');
    return { pid: id, ok: true };
  } catch (error) {
    return { pid: id, ok: false, error: error.code || error.message };
  }
}
