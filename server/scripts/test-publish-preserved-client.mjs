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

test('the configured publisher requires a seal, reproduces it, and recovers from human output drift', t => {
  const sandbox = makeSandbox(t);
  const bin = path.join(sandbox, 'bin');
  const calls = path.join(sandbox, 'npm-calls.jsonl');
  const configFile = path.join(sandbox, 'publication', 'CONFIGURED-PUBLICATION.json');
  const index = path.join(sandbox, dist, 'index.html');
  const canonical = readFileSync(index);
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'npm'), `#!${process.execPath}
import { appendFileSync, cpSync } from 'node:fs';
const args = process.argv.slice(2);
if (process.env.VITE_POSTHOG_KEY !== 'fixture-public-input' || process.env.FIXTURE_EXISTING_SETTING !== 'preserved') process.exit(2);
appendFileSync(process.env.CALLS, JSON.stringify(args) + String.fromCharCode(10));
if (args.includes('build')) {
  cpSync(process.env.BASELINE, 'client/dist', { recursive: true });
  appendFileSync('client/dist/index.html', process.env.FIXTURE_DRIFT || '<!-- approved configured output -->');
}
`, { mode: 0o700 });
  const env = {
    PATH: bin, CALLS: calls, NODE_ENV: 'production', BASELINE: path.join(repoRoot, dist),
    VITE_POSTHOG_KEY: 'fixture-public-input', FIXTURE_EXISTING_SETTING: 'preserved',
  };
  const run = (options = {}, args = []) => spawnSync(process.execPath, [publisher, ...args], {
    cwd: sandbox, encoding: 'utf8', env: { ...env, ...options },
  });
  const expected = [
    ['--prefix', 'client', 'ci', '--include=dev', '--no-audit', '--no-fund'],
    ['--prefix', 'client', 'run', 'build'],
  ];
  const unsealed = run();
  assert.equal(unsealed.status, 1);
  assert.equal(unsealed.stderr.trim(), 'configured_publication_required');
  assert.deepEqual(readFileSync(index), canonical);
  assert.throws(() => readFileSync(calls), { code: 'ENOENT' });

  const recorded = run({}, ['--record-configured']);
  assert.equal(recorded.status, 0, recorded.stderr);
  const report = JSON.parse(recorded.stdout);
  assert.equal(report.viteInvoked, true);
  assert.equal(report.inventorySha256, report.sealedInventorySha256);
  const receipt = readFileSync(configFile, 'utf8');
  assert.ok(!receipt.includes('fixture-public-input'));
  const configured = readFileSync(index);
  assert.notDeepEqual(configured, canonical);

  const wrongInputs = run({ VITE_POSTHOG_KEY: 'changed-input' });
  assert.equal(wrongInputs.status, 1);
  assert.equal(wrongInputs.stderr.trim(), 'configured_browser_input_drift');
  const dotenv = path.join(sandbox, 'client/.env.production.local');
  writeFileSync(dotenv, 'VITE_POSTHOG_KEY=another-shape\n');
  assert.equal(run().stderr.trim(), 'configured_browser_input_drift');
  rmSync(dotenv);
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse), expected);

  const failure = run({ FIXTURE_DRIFT: '<!-- unsealed human output -->' });
  assert.equal(failure.status, 1);
  assert.equal(failure.stderr.trim(), 'baseline_mismatch: index.html');
  assert.deepEqual(readFileSync(index), configured);
  assert.equal(readFileSync(configFile, 'utf8'), receipt);
  const recovered = run();
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.deepEqual(JSON.parse(recovered.stdout), report);
  assert.deepEqual(readFileSync(index), configured);

  const alternate = path.join(sandbox, 'alternate-client');
  linkMembers(path.join(repoRoot, dist), alternate);
  const wrongMount = run({ SAMEDAYDESK_CLIENT_DIST: alternate });
  assert.equal(wrongMount.status, 1);
  assert.equal(wrongMount.stderr.trim(), 'baseline_mismatch: index.html');
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse), [...expected, ...expected, ...expected]);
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
