const ANSI_RE = /\x1b\[[0-9;]*m/g;

export function stripAnsi(input) {
  return String(input).replace(ANSI_RE, '');
}

export function visibleWidth(input) {
  return [...stripAnsi(input)].length;
}

export function supportsColor(stream = process.stdout) {
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(stream && stream.isTTY);
}

export function createTheme(enabled = true) {
  const wrap = (open, close) => (value) =>
    enabled ? `\x1b[${open}m${value}\x1b[${close}m` : String(value);

  return {
    enabled,
    reset: enabled ? '\x1b[0m' : '',
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    italic: wrap(3, 23),
    underline: wrap(4, 24),
    inverse: wrap(7, 27),
    red: wrap(31, 39),
    green: wrap(32, 39),
    yellow: wrap(33, 39),
    blue: wrap(34, 39),
    magenta: wrap(35, 39),
    cyan: wrap(36, 39),
    gray: wrap(90, 39),
    white: wrap(97, 39),
  };
}

/** Truncate plain text to a maximum number of characters. */
export function clip(text, max) {
  if (max <= 0) return '';
  const chars = [...String(text)];
  if (chars.length <= max) return chars.join('');
  if (max === 1) return '…';
  return `${chars.slice(0, max - 1).join('')}…`;
}

/** Pad text to a target visible width. Understands ANSI (but does not truncate it). */
export function padTo(text, target, align = 'left') {
  const fill = ' '.repeat(Math.max(0, target - visibleWidth(text)));
  return align === 'right' ? `${fill}${text}` : `${text}${fill}`;
}

/** Truncate a string that may contain ANSI codes without breaking them. */
export function fitAnsi(text, max) {
  const source = String(text);
  if (max <= 0) return '';

  const plainLength = [...stripAnsi(source)].length;
  const limit = plainLength > max ? max - 1 : max;

  let out = '';
  let visible = 0;
  let index = 0;
  let sawAnsi = false;

  while (index < source.length && visible < limit) {
    if (source[index] === '\x1b') {
      const match = /^\x1b\[[0-9;]*m/.exec(source.slice(index));
      if (match) {
        out += match[0];
        index += match[0].length;
        sawAnsi = true;
        continue;
      }
    }
    out += source[index];
    visible += 1;
    index += 1;
  }

  if (plainLength > max) out += '…';
  return sawAnsi ? `${out}\x1b[0m` : out;
}
