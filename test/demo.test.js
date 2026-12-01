import assert from 'node:assert/strict';
import test from 'node:test';
import { demoData } from '../src/demo.js';

test('demo data mirrors the shape of a real scan', () => {
  const data = demoData();
  assert.equal(data.demo, true);
  assert.equal(data.total, 11);
  assert.equal(data.hidden, 4);
  assert.equal(data.entries.length, 7);
  assert.equal(data.entries[0].port, 3000);
  assert.equal(data.entries[0].framework, 'next');
});

test('demo data respects --all and --port filters', () => {
  assert.equal(demoData({ all: true }).entries.length, 11);

  const single = demoData({ port: 3000 });
  assert.equal(single.total, 1);
  assert.equal(single.entries[0].port, 3000);

  const hidden = demoData({ port: 22 });
  assert.equal(hidden.total, 1);
  assert.equal(hidden.hidden, 1);
  assert.equal(hidden.entries.length, 0);

  assert.equal(demoData({ port: 22, all: true }).entries.length, 1);
});
