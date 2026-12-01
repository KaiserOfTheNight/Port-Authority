import { spawn } from 'node:child_process';

const SENTINEL = '__PORTAUTHORITY__';
const UTF8 = '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8';

/**
 * A long-lived PowerShell process. Starting PowerShell is the expensive part on
 * Windows (1-3s); after that, WMI queries are cheap. One host is shared across
 * every refresh of an interactive session.
 */
export function createPowerShellHost() {
  let child = null;
  let buffer = '';
  let sequence = 0;
  let pending = null;
  let dead = false;
  let starting = null;

  function onData(chunk) {
    buffer += chunk;
    const marker = `${SENTINEL}:`;

    for (;;) {
      const index = buffer.indexOf(marker);
      if (index === -1) return;

      const rest = buffer.slice(index + marker.length);
      const newline = rest.indexOf('\n');
      if (newline === -1) return; // the id line is not complete yet

      const id = rest.slice(0, newline).trim();
      const payload = buffer.slice(0, index).replace(/\r?\n$/, '').trim();
      buffer = rest.slice(newline + 1);

      if (pending && pending.id === id) {
        const current = pending;
        pending = null;
        current.resolve(payload);
      }
    }
  }

  function start() {
    if (starting) return starting;

    starting = new Promise((resolve, reject) => {
      try {
        child = spawn(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
          { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
        );
      } catch (error) {
        dead = true;
        reject(error);
        return;
      }

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', onData);
      child.stderr.on('data', () => {});

      child.on('error', (error) => {
        dead = true;
        if (pending) {
          const current = pending;
          pending = null;
          current.reject(error);
        }
        reject(error);
      });

      child.on('exit', () => {
        dead = true;
        if (pending) {
          const current = pending;
          pending = null;
          current.reject(new Error('PowerShell exited'));
        }
      });

      resolve();
    });

    return starting;
  }

  async function query(script, { timeout = 15000 } = {}) {
    await start();
    if (dead) throw new Error('PowerShell is not available');
    if (pending) throw new Error('PowerShell host is busy');

    const id = String((sequence += 1));
    const line = `$ErrorActionPreference='Stop'; try { ${script} } catch { Write-Output '[]' }; Write-Output '${SENTINEL}:${id}'`;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pending && pending.id === id) {
          pending = null;
          reject(new Error('PowerShell query timed out'));
        }
      }, timeout);

      pending = {
        id,
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };

      try {
        child.stdin.write(`${UTF8}; ${line}\n`);
      } catch (error) {
        clearTimeout(timer);
        pending = null;
        reject(error);
      }
    });
  }

  function close() {
    dead = true;
    if (!child) return;
    const proc = child;
    child = null;
    try {
      proc.stdin.end('exit\n');
    } catch {
      /* already gone */
    }
    try {
      proc.stdout.removeAllListeners('data');
      proc.stderr.removeAllListeners('data');
      proc.stdout.destroy();
      proc.stderr.destroy();
    } catch {
      /* already gone */
    }
    try {
      proc.unref();
      proc.kill();
    } catch {
      /* already gone */
    }
  }

  return {
    start,
    query,
    close,
    get alive() {
      return Boolean(child) && !dead;
    },
  };
}
