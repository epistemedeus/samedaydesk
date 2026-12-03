import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const RECEIPT = 'publication/PRESERVED-PUBLICATION.json';
const DIST = 'client/dist';
const SCHEMA = 'pilot.root22900.preserved-publication.v2';
const FILE_CAP = 16 * 1024 * 1024;
const ROOT_CAP = 80_000_000;
const CLIENT_SOURCE = ['client/index.html', 'client/package.json', 'client/package-lock.json',
  'client/public', 'client/scripts', 'client/src', 'client/tsconfig.app.json',
  'client/tsconfig.json', 'client/tsconfig.node.json', 'client/vite.config.ts'];
export const BUILD_SOURCE = [...CLIENT_SOURCE,
  'package.json', 'package-lock.json',
  'server/config/paid-gateway-availability.json',
  'server/lib/paid-gateway-availability.js', 'server/lib/spa-route-shells.js',
  'server/scripts/generate-route-shells.js', 'server/scripts/project-gateway-availability.js',
  'server/scripts/publish-preserved-client.mjs', 'tools/browser-smoke/lib.mjs'];
const PUBLIC_BUILD_ENV = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY',
  'VITE_STRIPE_PUBLISHABLE_KEY', 'VITE_POSTHOG_KEY', 'VITE_POSTHOG_HOST'];

function refuse(reason) {
  throw new Error(reason);
}

function safeRelative(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 4096 && !name.startsWith('/') &&
    !name.includes('\\') && !/[\x00-\x1f\x7f]/.test(name) &&
    name.split('/').every(part => part && part !== '.' && part !== '..');
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function inventory(root, paths, missing) {
  const rows = [];
  let total = 0;
  function visit(relative) {
    if (relative && !safeRelative(relative)) refuse('path_refused');
    const absolute = path.join(root, relative);
    let stat;
    try {
      stat = lstatSync(absolute);
    } catch {
      refuse(missing);
    }
    if (stat.isSymbolicLink()) refuse('link_refused');
    if (stat.isDirectory()) {
      for (const name of readdirSync(absolute)) visit(relative ? `${relative}/${name}` : name);
      return;
    }
    if (!stat.isFile()) refuse('special_refused');
    if (stat.size > FILE_CAP) refuse('member_too_large');
    const contents = readFileSync(absolute);
    if (contents.length !== stat.size) refuse('member_changed');
    total += contents.length;
    if (total > ROOT_CAP) refuse('root_too_large');
    rows.push([relative, contents.length, sha256(contents)]);
  }
  for (const name of paths) visit(name);
  rows.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const digest = sha256(JSON.stringify(rows.map(([name, , hash]) => [name, hash])));
  return { rows, files: rows.length, bytes: total, inventorySha256: digest };
}

function distInventory() {
  if (!lstatSync(DIST, { throwIfNoEntry: false })?.isDirectory()) refuse('dist_required');
  return inventory(DIST, [''], 'dist_required');
}

function sourceInventory() {
  return inventory('.', BUILD_SOURCE, 'publication_source_required');
}

function expected({ files, bytes, inventorySha256 }) {
  return { files, bytes, inventorySha256 };
}

function verifyReceipt() {
  if (!lstatSync(RECEIPT, { throwIfNoEntry: false })?.isFile()) refuse('publication_receipt_required');
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(RECEIPT, 'utf8'));
  } catch {
    refuse('publication_receipt_refused');
  }
  if (receipt?.schema !== SCHEMA || receipt.consumedBeforeServe !== true) refuse('publication_unconsumed');
  if (receipt.completeRoot !== true || !Array.isArray(receipt.members) || !receipt.members.length) {
    refuse('subset_receipt_refused');
  }

  const source = sourceInventory();
  if (receipt.source?.files !== source.files || receipt.source?.inventorySha256 !== source.inventorySha256) {
    refuse('publication_source_drift');
  }

  const dist = distInventory();
  const members = new Map();
  for (const row of receipt.members) {
    if (!Array.isArray(row) || row.length !== 3 || !safeRelative(row[0]) || members.has(row[0])) {
      refuse('subset_receipt_refused');
    }
    if (!Number.isSafeInteger(row[1]) || row[1] < 0 || !/^[a-f0-9]{64}$/.test(row[2])) {
      refuse('publication_receipt_refused');
    }
    members.set(row[0], row);
  }
  if (dist.files !== members.size) refuse(dist.files < members.size ? 'full_root_required' : 'extra_member_refused');
  for (const [name, bytes, hash] of dist.rows) {
    const row = members.get(name);
    if (!row) refuse('full_root_required');
    if (row[1] !== bytes || row[2] !== hash) refuse(`baseline_mismatch: ${name}`);
  }
  if (receipt.expected?.files !== dist.files || receipt.expected?.bytes !== dist.bytes ||
      receipt.expected?.inventorySha256 !== dist.inventorySha256) refuse('whole_inventory_digest_refused');
  return { source, dist };
}

function runNpm(args, env) {
  execFileSync('npm', args, { env, stdio: ['ignore', 2, 2] });
}

async function buildPreservingArt(build) {
  const { CARDS } = await import('../../client/scripts/gen-og.mjs');
  const names = [...CARDS.map(card => card.file), 'favicon.svg', 'favicon.ico',
    'favicon-32.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png'];
  const art = names.map(name => [name, readFileSync(path.join('client/public', name))]);
  try {
    build();
  } finally {
    for (const [name, bytes] of art) writeFileSync(path.join('client/public', name), bytes);
  }
  for (const [name, bytes] of art) writeFileSync(path.join(DIST, name), bytes);
}

function buildForReceipt() {
  const env = { ...process.env };
  for (const name of PUBLIC_BUILD_ENV) env[name] = '';
  return buildPreservingArt(() => runNpm(['run', 'build'], env));
}

async function recordPublication() {
  await buildForReceipt();
  const source = sourceInventory();
  const dist = distInventory();
  writeFileSync(RECEIPT, JSON.stringify({
    schema: SCHEMA,
    consumedBeforeServe: true,
    completeRoot: true,
    site: 'sds',
    source: expected(source),
    members: dist.rows,
    expected: expected(dist),
  }, null, 2) + '\n');
}

function hasBrowserBuildInputs() {
  if (PUBLIC_BUILD_ENV.some(name => Boolean(process.env[name]))) return true;
  // Vite can also receive public values from a local production-mode dotenv file.
  if (['.env', '.env.local', '.env.production', '.env.production.local']
    .some(name => lstatSync(path.join('client', name), { throwIfNoEntry: false }))) return true;
  return Boolean(process.env.NODE_ENV && process.env.NODE_ENV !== 'production');
}

async function buildManagedClient(sealed) {
  await buildPreservingArt(() => {
    runNpm(['--prefix', 'client', 'ci', '--include=dev', '--no-audit', '--no-fund'], process.env);
    runNpm(['--prefix', 'client', 'run', 'build'], process.env);
  });
  if (sourceInventory().inventorySha256 !== sealed.source.inventorySha256) refuse('publication_source_drift');

  // Vite hashes the configured browser bundles and their dependent HTML anew.
  // The static corpus must still be exactly the one checked in normal CI.
  const isStatic = ([name]) => name !== 'index.html' &&
    !['.vite/', 'assets/', 'route-shells/'].some(prefix => name.startsWith(prefix));
  const dist = distInventory();
  if (JSON.stringify(dist.rows.filter(isStatic)) !== JSON.stringify(sealed.dist.rows.filter(isStatic))) {
    refuse('managed_static_output_drift');
  }
  return dist;
}

if (import.meta.main) {
  try {
    const [mode, ...extra] = process.argv.slice(2);
    if (extra.length || (mode && !['--record', '--reproduce', '--verify'].includes(mode))) {
      refuse('publication_mode_refused');
    }
    if (mode === '--record') await recordPublication();
    if (mode === '--reproduce') {
      verifyReceipt();
      await buildForReceipt();
    }
    const sealed = verifyReceipt();
    // With no browser overrides, consume the authenticated complete client tree.
    // Configured browser values retain the normal managed build path.
    const rebuild = !mode && hasBrowserBuildInputs();
    const dist = rebuild ? await buildManagedClient(sealed) : sealed.dist;
    const viteInvoked = rebuild || mode === '--record' || mode === '--reproduce';
    console.log(JSON.stringify({
      ok: true,
      viteInvoked,
      ...expected(dist),
      sealedInventorySha256: sealed.dist.inventorySha256,
      sourceInventorySha256: sealed.source.inventorySha256,
    }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
