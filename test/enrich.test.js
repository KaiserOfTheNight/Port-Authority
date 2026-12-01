import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  detectFramework,
  findProject,
  frameworkFromProject,
  gitBranch,
  isBackground,
  kindFor,
  normalize,
  projectFromContainment,
  projectName,
} from '../src/enrich.js';

function fixture() {
  const base = mkdtempSync(path.join(os.tmpdir(), 'portauthority-test-'));
  return {
    base: path.resolve(base),
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  };
}

test('framework detection is gated on the real process family', () => {
  // VS Code utilities mention node/mojo in their args; they are not Node apps.
  assert.equal(
    detectFramework(
      'Code',
      '"C:\\Code.exe" --type=utility --utility-sub-type=node.mojom.NodeService',
      'C:\\Program Files\\Microsoft VS Code\\Code.exe',
    ),
    null,
  );

  assert.equal(
    detectFramework('node', 'node C:\\app\\node_modules\\next\\dist\\bin\\next dev'),
    'next',
  );
  assert.equal(detectFramework('node', 'node server.js'), 'node');
  assert.equal(detectFramework('python', 'python -m uvicorn app:app --reload'), 'uvicorn');
  assert.equal(detectFramework('python', 'python manage.py runserver'), 'django');
  assert.equal(detectFramework('ruby', 'puma -C config/puma.rb'), 'rails');
  assert.equal(detectFramework('postgres', 'postgres -D /var/lib/postgresql'), 'postgres');
  assert.equal(detectFramework('docker-proxy', 'docker-proxy -proto tcp'), 'docker');
  assert.equal(detectFramework('ollama', 'ollama serve'), 'ollama');
});

test('frameworkFromProject reads package.json dependencies', () => {
  const { base, cleanup } = fixture();
  try {
    writeFileSync(
      path.join(base, 'package.json'),
      JSON.stringify({ name: 'web', dependencies: { next: '14.0.0', react: '18.0.0' } }),
    );
    assert.equal(frameworkFromProject(base), 'next');
  } finally {
    cleanup();
  }
});

test('kindFor colors apps, databases, runtimes and infra', () => {
  assert.equal(kindFor('next', 'node'), 'web');
  assert.equal(kindFor('postgres', 'postgres'), 'db');
  assert.equal(kindFor('node', 'node'), 'runtime');
  assert.equal(kindFor('docker', 'docker-proxy'), 'infra');
  assert.equal(kindFor(null, 'Code'), 'other');
});

test('projectFromContainment resolves node_modules and virtualenv paths', () => {
  const { base, cleanup } = fixture();
  try {
    const inside = path.join(base, 'node_modules', 'next', 'dist');
    mkdirSync(inside, { recursive: true });
    assert.equal(path.normalize(projectFromContainment(inside)), path.normalize(base));

    const venv = path.join(base, '.venv', 'lib', 'python3.12', 'site-packages');
    mkdirSync(venv, { recursive: true });
    assert.equal(path.normalize(projectFromContainment(venv)), path.normalize(base));
  } finally {
    cleanup();
  }
});

test('findProject walks up to the nearest manifest, but not past node_modules', () => {
  const { base, cleanup } = fixture();
  try {
    writeFileSync(path.join(base, 'package.json'), JSON.stringify({ name: 'fixture-app' }));
    const deep = path.join(base, 'src', 'components', 'buttons');
    mkdirSync(deep, { recursive: true });

    assert.equal(findProject(deep), base);
    assert.equal(projectName(base), 'fixture-app');

    const dependency = path.join(base, 'node_modules', 'some-package');
    mkdirSync(dependency, { recursive: true });
    writeFileSync(path.join(dependency, 'package.json'), JSON.stringify({ name: 'some-package' }));
    assert.equal(findProject(dependency), base);
  } finally {
    cleanup();
  }
});

test('gitBranch reads plain and uncommitted HEAD files', () => {
  const { base, cleanup } = fixture();
  try {
    const gitDir = path.join(base, '.git');
    mkdirSync(gitDir, { recursive: true });
    writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/feat/checkout\n');
    assert.equal(gitBranch(base), 'feat/checkout');

    writeFileSync(path.join(gitDir, 'HEAD'), 'a1b2c3d4e5f6a7b8c9d0\n');
    assert.equal(gitBranch(base), 'a1b2c3d');
  } finally {
    cleanup();
  }
});

test('isBackground always hides pid 4 and respects explicit flags', () => {
  assert.equal(isBackground({ pid: 4, process: 'System', framework: null }), true);
  assert.equal(isBackground({ pid: 42, process: 'node', framework: null, background: true }), true);
  assert.equal(isBackground({ pid: 42, process: 'node', framework: 'next' }), false);
});

test('normalize merges sockets, enriches projects and hides system services', () => {
  const { base, cleanup } = fixture();
  try {
    writeFileSync(path.join(base, 'package.json'), JSON.stringify({ name: 'fixture-app' }));
    const bin = path.join(base, 'node_modules', 'next', 'dist', 'bin', 'next');

    const rows = [
      { protocol: 'tcp', address: '0.0.0.0', port: 3000, pid: 8124, process: 'node', command: `node ${bin} dev` },
      { protocol: 'tcp', address: '::', port: 3000, pid: 8124, process: 'node', command: `node ${bin} dev` },
      { protocol: 'tcp', address: '0.0.0.0', port: 445, pid: 4, process: 'System' },
    ];

    const data = normalize(rows);
    assert.equal(data.total, 2);
    assert.equal(data.hidden, 1);
    assert.equal(data.entries.length, 1);

    const app = data.entries[0];
    assert.equal(app.port, 3000);
    assert.equal(app.framework, 'next');
    assert.equal(app.kind, 'web');
    assert.equal(app.projectName, 'fixture-app');
    assert.equal(app.bind, '*');
    assert.deepEqual(app.addresses.sort(), ['0.0.0.0', '::'].sort());
    assert.equal(app.background, false);
  } finally {
    cleanup();
  }
});

test('normalize filters to a single port when asked', () => {
  const rows = [
    { protocol: 'tcp', address: '127.0.0.1', port: 3000, pid: 10, process: 'node' },
    { protocol: 'tcp', address: '127.0.0.1', port: 5432, pid: 20, process: 'postgres' },
  ];
  const data = normalize(rows, { all: true, port: 5432 });
  assert.equal(data.total, 1);
  assert.equal(data.entries[0].port, 5432);
});
