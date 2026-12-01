import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseLsof,
  parseLsofCwd,
  parseNetstat,
  parsePs,
  parseSs,
  parseTasklist,
  splitHostPort,
} from '../src/parse.js';

test('splitHostPort understands IPv4, IPv6 and wildcard sockets', () => {
  assert.deepEqual(splitHostPort('0.0.0.0:3000'), { address: '0.0.0.0', port: 3000 });
  assert.deepEqual(splitHostPort('[::1]:5432'), { address: '::1', port: 5432 });
  assert.deepEqual(splitHostPort('[::]:8080'), { address: '::', port: 8080 });
  assert.deepEqual(splitHostPort('*:4000'), { address: '*', port: 4000 });
  assert.deepEqual(splitHostPort('127.0.0.53%lo:53'), { address: '127.0.0.53', port: 53 });
  assert.equal(splitHostPort('nonsense'), null);
  assert.equal(splitHostPort('localhost:http'), null);
  assert.equal(splitHostPort(null), null);
});

test('parseNetstat keeps listening sockets and ignores established ones', () => {
  const fixture = `
  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       8124
  TCP    127.0.0.1:5432         0.0.0.0:0              LISTENING       412
  TCP    [::]:8080              [::]:0                 LISTENING       6110
  TCP    127.0.0.1:5000         127.0.0.1:60000        ESTABLISHED     999
  TCP    [::1]:7000             [::]:0                 LISTENING       7001
  `;

  const rows = parseNetstat(fixture);
  assert.equal(rows.length, 4);
  assert.deepEqual(
    rows.map((row) => [row.address, row.port, row.pid]),
    [
      ['0.0.0.0', 3000, 8124],
      ['127.0.0.1', 5432, 412],
      ['::', 8080, 6110],
      ['::1', 7000, 7001],
    ],
  );
});

test('parseSs extracts listener addresses and process owners', () => {
  const fixture = `
State  Recv-Q Send-Q Local Address:Port  Peer Address:Port Process
LISTEN 0      511    127.0.0.1:3000      0.0.0.0:*     users:(("node",pid=8124,fd=21))
LISTEN 0      128    [::]:8080           [::]:*        users:(("nginx",pid=10,fd=6))
ESTAB  0      0      127.0.0.1:5000      127.0.0.1:6000
  `;

  const rows = parseSs(fixture);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    protocol: 'tcp',
    address: '127.0.0.1',
    port: 3000,
    pid: 8124,
    process: 'node',
  });
  assert.equal(rows[1].process, 'nginx');
  assert.equal(rows[1].port, 8080);
});

test('parseLsof groups names under their process and drops connections', () => {
  const fixture = [
    'p8124',
    'cnode',
    'n*:3000',
    'n127.0.0.1:3000->127.0.0.1:61000',
    'p412',
    'cpostgres',
    'n127.0.0.1:5432',
  ].join('\n');

  const rows = parseLsof(fixture);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    protocol: 'tcp',
    address: '*',
    port: 3000,
    pid: 8124,
    process: 'node',
  });
  assert.equal(rows[1].process, 'postgres');
});

test('parseLsofCwd, parsePs and parseTasklist build pid maps', () => {
  assert.deepEqual(
    [...parseLsofCwd('p8124\nnC:\\code\\app\np412\nn/var/lib/postgres')],
    [
      [8124, 'C:\\code\\app'],
      [412, '/var/lib/postgres'],
    ],
  );

  assert.deepEqual(
    [...parsePs('  8124 node server.js\n  412 /usr/bin/postgres -D /var/lib\n')],
    [
      [8124, 'node server.js'],
      [412, '/usr/bin/postgres -D /var/lib'],
    ],
  );

  assert.deepEqual(
    [...parseTasklist('"node.exe","8124","Console","1","10,000 K"\n"Code.exe","11372","Console","1","1 K"\n')],
    [
      [8124, 'node.exe'],
      [11372, 'Code.exe'],
    ],
  );
});
