import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILD_SOURCE } from './publish-preserved-client.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const publisher = path.join(repoRoot, 'server/scripts/publish-preserved-client.mjs');
const receiptFile = 'publication/PRESERVED-PUBLICATION.json';
const dist = 'client/dist';
const expectedCommand =
  'node server/scripts/publish-preserved-client.mjs && npm run foundry:runtime -- --deployable && npm run foundry:managed-probe';

function runPublisher(cwd, ...args) {
  return spawnSync(process.execPath, [publisher, ...args], { cwd, encoding: 'utf8' });
}

function linkMembers(source, destination) {
  if (statSync(source).isDirectory()) {
    mkdirSync(destination, { recursive: true });
    for (const name of readdirSync(source)) {
      linkMembers(path.join(source, name), path.join(destination, name));
    }
  } else {
    mkdirSync(path.dirname(destination), { recursive: true });
    linkSync(source, destination);
  }
}

function makeSandbox(t) {
  let lastError;
  for (const root of [tmpdir(), repoRoot]) {
    const sandbox = mkdtempSync(path.join(root, 'sds-preserved-publish-'));
    try {
      for (const file of [...BUILD_SOURCE, dist, receiptFile]) {
        linkMembers(path.join(repoRoot, file), path.join(sandbox, file));
      }
      t.after(() => rmSync(sandbox, { recursive: true, force: true }));
      return sandbox;
    } catch (error) {
      lastError = error;
      rmSync(sandbox, { recursive: true, force: true });
    }
  }
  throw lastError;
}

test('build:managed-foundry enters the preserved publisher before the runtime probe', () => {
  const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['build:managed-foundry'], expectedCommand);
});

test('the exact source and built output are accepted in a Gitless tree', t => {
  const sandbox = makeSandbox(t);
  const receipt = JSON.parse(readFileSync(path.join(sandbox, receiptFile), 'utf8'));
  const result = runPublisher(sandbox, '--verify');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    ok: true,
    viteInvoked: false,
    ...receipt.expected,
    sealedInventorySha256: receipt.expected.inventorySha256,
    sourceInventorySha256: receipt.source.inventorySha256,
  });
  assert.equal(result.stderr, '');
});

test('the unconfigured managed publisher consumes the complete seal without npm', t => {
  const sandbox = makeSandbox(t);
  const result = spawnSync(process.execPath, [publisher], {
    cwd: sandbox, encoding: 'utf8', env: { PATH: '', NODE_ENV: 'production' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), JSON.parse(runPublisher(sandbox, '--verify').stdout));
});

test('configured browser inputs keep the managed install and build in order', t => {
  const sandbox = makeSandbox(t);
  const bin = path.join(sandbox, 'bin');
  const calls = path.join(sandbox, 'npm-calls.jsonl');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'npm'), `#!${process.execPath}
import { appendFileSync } from 'node:fs';
appendFileSync(process.env.CALLS, JSON.stringify(process.argv.slice(2)) + String.fromCharCode(10));
`, { mode: 0o700 });
  const env = { PATH: bin, CALLS: calls, NODE_ENV: 'production' };
  const expected = [
    ['--prefix', 'client', 'ci', '--include=dev', '--no-audit', '--no-fund'],
    ['--prefix', 'client', 'run', 'build'],
  ];
  const fromEnvironment = spawnSync(process.execPath, [publisher], {
    cwd: sandbox, encoding: 'utf8', env: { ...env, VITE_POSTHOG_KEY: 'fixture-public-input' },
  });
  assert.equal(fromEnvironment.status, 0, fromEnvironment.stderr);
  assert.equal(JSON.parse(fromEnvironment.stdout).viteInvoked, true);
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse), expected);

  writeFileSync(path.join(sandbox, 'client/.env.production.local'), 'VITE_POSTHOG_KEY=fixture-public-input\n');
  const fromDotenv = spawnSync(process.execPath, [publisher], { cwd: sandbox, encoding: 'utf8', env });
  assert.equal(fromDotenv.status, 0, fromDotenv.stderr);
  assert.equal(JSON.parse(fromDotenv.stdout).viteInvoked, true);
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse), [...expected, ...expected]);
});

test('the managed publisher refuses a source-only copy edit before compilation', t => {
  const sandbox = makeSandbox(t);
  const name = 'client/public/skillguard.html';
  const edited = path.join(sandbox, name);
  const original = readFileSync(edited, 'utf8');
  const changed = original.replace('Show equivalent command', 'Show the equivalent command');
  assert.notEqual(changed, original);
  rmSync(edited);
  writeFileSync(edited, changed);

  const result = runPublisher(sandbox);
  assert.notEqual(result.status, 0);
  assert.equal(result.stderr.trim(), 'publication_source_drift');
  assert.equal(result.stdout, '');

  copyFileSync(path.join(repoRoot, name), edited);
  const recovered = runPublisher(sandbox, '--verify');
  assert.equal(recovered.status, 0, recovered.stderr);
});

test('the managed publisher refuses a file outside the sealed output membership', t => {
  const sandbox = makeSandbox(t);
  writeFileSync(path.join(sandbox, dist, 'wrong-membership-extra.txt'), 'extra\n');
  const result = runPublisher(sandbox);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /extra_member_refused/);
  assert.equal(result.stdout, '');
});
