import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoData } from '../src/demo.js';
import { renderTable } from '../src/render.js';
import { visibleWidth } from '../src/theme.js';

const here = dirname(fileURLToPath(import.meta.url));
const output = join(here, '..', 'docs', 'demo.svg');

const COLORS = {
  31: '#ff7b72',
  32: '#7ee787',
  33: '#e3b341',
  34: '#79c0ff',
  35: '#d2a8ff',
  36: '#56d4dd',
  90: '#8b949e',
  97: '#f0f6fc',
};
const DEFAULT_FILL = '#c9d1d9';
const FONT = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";
const FONT_SIZE = 14;
const CHAR_WIDTH = 8.4;
const LINE_HEIGHT = 21;
const PAD_X = 24;
const TOP = 54;

function escapeXml(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function blankStyle() {
  return { fg: null, bold: false, dim: false, italic: false, underline: false, inverse: false };
}

function applyCodes(style, codes) {
  const list = codes === '' ? [0] : codes.split(';').map((code) => Number(code) || 0);
  for (const code of list) {
    if (code === 0) Object.assign(style, blankStyle());
    else if (code === 1) style.bold = true;
    else if (code === 2) style.dim = true;
    else if (code === 3) style.italic = true;
    else if (code === 4) style.underline = true;
    else if (code === 7) style.inverse = true;
    else if (code === 22) {
      style.bold = false;
      style.dim = false;
    } else if (code === 23) style.italic = false;
    else if (code === 24) style.underline = false;
    else if (code === 27) style.inverse = false;
    else if (code === 39) style.fg = null;
    else if (COLORS[code]) style.fg = code;
  }
}

/** Turn one ANSI-colored line into a list of character runs with a shared style. */
function runsOf(line) {
  const runs = [];
  const style = blankStyle();
  const re = /\x1b\[([0-9;]*)m/g;
  let last = 0;
  let match;

  const push = (text) => {
    if (!text) return;
    const key = `${style.fg}|${style.bold}|${style.dim}|${style.italic}|${style.underline}|${style.inverse}`;
    const previous = runs[runs.length - 1];
    if (previous && previous.key === key) previous.text += text;
    else runs.push({ key, text, style: { ...style } });
  };

  while ((match = re.exec(line))) {
    push(line.slice(last, match.index));
    applyCodes(style, match[1]);
    last = re.lastIndex;
  }
  push(line.slice(last));
  return runs;
}

function tspan(run) {
  const { style } = run;
  const attrs = [`fill="${style.inverse ? '#0d1117' : COLORS[style.fg] || DEFAULT_FILL}"`];
  if (style.bold) attrs.push('font-weight="700"');
  if (style.dim) attrs.push('opacity="0.62"');
  if (style.italic) attrs.push('font-style="italic"');
  if (style.underline) attrs.push('text-decoration="underline"');
  return `<tspan ${attrs.join(' ')}>${escapeXml(run.text)}</tspan>`;
}

const table = renderTable(demoData(), { color: true, width: 100 });
const plainLines = table.split('\n');
const width = Math.max(...plainLines.map((line) => visibleWidth(line)));
const windowWidth = Math.round(width * CHAR_WIDTH + PAD_X * 2);
const windowHeight = Math.round(TOP + plainLines.length * LINE_HEIGHT + 22);

const rows = plainLines
  .map((line, index) => {
    const y = TOP + index * LINE_HEIGHT + 14;
    const spans = runsOf(line).map(tspan).join('');
    return `    <text x="${PAD_X}" y="${y}" xml:space="preserve">${spans}</text>`;
  })
  .join('\n');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${windowWidth}" height="${windowHeight}" viewBox="0 0 ${windowWidth} ${windowHeight}" role="img" aria-label="Port Authority showing listening ports, processes, projects and git branches">
  <defs>
    <clipPath id="window">
      <rect x="0" y="0" width="${windowWidth}" height="${windowHeight}" rx="12" />
    </clipPath>
  </defs>
  <g clip-path="url(#window)">
    <rect width="${windowWidth}" height="${windowHeight}" fill="#0d1117" />
    <rect width="${windowWidth}" height="36" fill="#161b22" />
    <line x1="0" y1="36" x2="${windowWidth}" y2="36" stroke="#30363d" />
    <circle cx="20" cy="18" r="6" fill="#ff5f57" />
    <circle cx="40" cy="18" r="6" fill="#febc2e" />
    <circle cx="60" cy="18" r="6" fill="#28c840" />
    <text x="80" y="23" fill="#8b949e" font-family="${FONT}" font-size="12">portauthority — demo</text>
    <g font-family="${FONT}" font-size="${FONT_SIZE}">
${rows}
    </g>
  </g>
  <rect x="0.5" y="0.5" width="${windowWidth - 1}" height="${windowHeight - 1}" rx="12" fill="none" stroke="#30363d" />
</svg>
`;

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, svg);
process.stdout.write(`wrote ${output} (${windowWidth}x${windowHeight})\n`);
