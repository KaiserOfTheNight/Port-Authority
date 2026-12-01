import assert from 'node:assert/strict';
import test from 'node:test';
import { demoData } from '../src/demo.js';
import { chooseColumns, redact, renderScreen, renderTable } from '../src/render.js';
import { createTheme, fitAnsi, stripAnsi, visibleWidth } from '../src/theme.js';

test('chooseColumns drops columns on narrow terminals and keeps priority ones', () => {
  const wide = chooseColumns(120);
  assert.deepEqual(wide.columns, ['port', 'process', 'pid', 'project', 'branch', 'bind']);

  const narrow = chooseColumns(40);
  assert.equal(narrow.columns[0], 'port');
  assert.equal(narrow.columns[1], 'process');
  assert.ok(!narrow.columns.includes('bind'));
  assert.ok(wide.widths.project >= narrow.widths.project);
});

test('renderTable fits the requested width and includes project + branch', () => {
  const data = demoData();
  for (const width of [120, 100, 72, 50]) {
    const output = renderTable(data, { color: false, width });
    for (const line of output.split('\n')) {
      assert.ok(
        visibleWidth(line) <= width,
        `line is ${visibleWidth(line)} wide (max ${width}): ${JSON.stringify(stripAnsi(line))}`,
      );
    }
    assert.match(output, /Port Authority/);
  }

  const output = renderTable(data, { color: false, width: 120 });
  assert.match(output, /next/);
  assert.match(output, /acme-web/);
  assert.match(output, /feat\/checkout/);
  assert.match(output, /4 background services hidden/);
});

test('renderTable handles an empty scan', () => {
  const output = renderTable({ entries: [], hidden: 0, total: 0, at: Date.now() }, { width: 100 });
  assert.match(output, /No listening ports found/);
  assert.match(output, /0 sockets listening/);
});

test('renderScreen marks the selected row and keeps the width', () => {
  const data = demoData();
  const state = {
    entries: data.entries,
    hidden: data.hidden,
    total: data.total,
    selected: 2,
    offset: 0,
    showAll: false,
    status: null,
    confirming: null,
    demo: true,
  };

  const output = renderScreen(state, { width: 100, height: 20, theme: createTheme(false) });
  for (const line of output.split('\n')) assert.ok(visibleWidth(line) <= 100);

  assert.match(output, /▸/);
  assert.match(output, /↑↓ move/);
  assert.match(output, /q quit/);
});

test('redact hides tokens, keys, passwords and auth values', () => {
  const command =
    'node server.js --api-key=abc123 --token topsecret --password hunter2 --auth "Bearer xyz"';
  const safe = redact(command);
  assert.ok(!safe.includes('abc123'));
  assert.ok(!safe.includes('topsecret'));
  assert.ok(!safe.includes('hunter2'));
  assert.ok(!safe.includes('xyz'));
  assert.match(safe, /--api-key=\*\*\*/);
});

test('fitAnsi truncates ANSI-colored text without breaking the escape', () => {
  const colored = '\x1b[31mhello world\x1b[39m';
  const fitted = fitAnsi(colored, 5);
  assert.equal(visibleWidth(fitted), 5);
  assert.ok(stripAnsi(fitted).endsWith('…'));
  assert.match(fitted, /^\x1b\[31m/);

  assert.equal(visibleWidth(fitAnsi(colored, 100)), 11);
});
