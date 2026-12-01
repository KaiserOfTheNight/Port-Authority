import { collectDarwin, collectLinux, collectWindows } from './platform.js';
import { normalize } from './enrich.js';
import { demoData } from './demo.js';
import { killPid } from './kill.js';
import { createPowerShellHost } from './pshost.js';

/**
 * Scan the machine and return normalized, enriched port entries.
 * @param {{ all?: boolean, demo?: boolean, port?: number|null, host?: object, fast?: boolean }} options
 */
export async function collect(options = {}) {
  if (options.demo) return demoData(options);

  let raw = [];
  try {
    if (process.platform === 'win32') {
      const host = options.host || createPowerShellHost();
      const owned = !options.host;
      try {
        raw = await collectWindows(host, options);
      } finally {
        if (owned) host.close();
      }
    } else if (process.platform === 'darwin') {
      raw = collectDarwin();
    } else {
      raw = collectLinux();
    }
  } catch (error) {
    throw new Error(`could not scan ports: ${error && error.message ? error.message : error}`);
  }

  return normalize(raw, options);
}

export { killPid };
