import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const RECEIPT = 'publication/PRESERVED-PUBLICATION.json';
const CONFIGURED_RECEIPT = 'publication/CONFIGURED-PUBLICATION.json';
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
const CLIENT_ENV_FILES = ['.env', '.env.local', '.env.production', '.env.production.local'];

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

function distInventory(root = DIST) {
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) refuse('dist_required');
  return inventory(root, [''], 'dist_required');
}

function sourceInventory() {
  return inventory('.', BUILD_SOURCE, 'publication_source_required');
}

function expected({ files, bytes, inventorySha256 }) {
  return { files, bytes, inventorySha256 };
}

function readReceipt(file, source) {
  const configured = file === CONFIGURED_RECEIPT;
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
    refuse(configured ? 'configured_publication_required' : 'publication_receipt_required');
  }
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    refuse('publication_receipt_refused');
  }
  if (receipt?.schema !== SCHEMA || receipt.consumedBeforeServe !== true) refuse('publication_unconsumed');
  if (receipt.completeRoot !== true || !Array.isArray(receipt.members) || !receipt.members.length) {
    refuse('subset_receipt_refused');
  }

  if (receipt.source?.files !== source.files || receipt.source?.inventorySha256 !== source.inventorySha256) {
    refuse('publication_source_drift');
  }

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
  if (configured && !/^[a-f0-9]{64}$/.test(receipt.browserInputsSha256 ?? '')) refuse('configured_publication_refused');
  return { receipt, members };
}

function verifyOutput(dist, sealed) {
  const { receipt, members } = sealed;
  if (dist.files !== members.size) refuse(dist.files < members.size ? 'full_root_required' : 'extra_member_refused');
  for (const [name, bytes, hash] of dist.rows) {
    const row = members.get(name);
    if (!row) refuse('full_root_required');
    if (row[1] !== bytes || row[2] !== hash) refuse(`baseline_mismatch: ${name}`);
  }
  if (receipt.expected?.files !== dist.files || receipt.expected?.bytes !== dist.bytes ||
      receipt.expected?.inventorySha256 !== dist.inventorySha256) refuse('whole_inventory_digest_refused');
  return dist;
}

function verifyMountedOutput(sealed) {
  const override = process.env.SAMEDAYDESK_CLIENT_DIST;
  if (override && path.resolve(override) !== path.resolve(DIST)) {
    verifyOutput(distInventory(path.resolve(override)), sealed);
  }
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
  writeReceipt(RECEIPT, sourceInventory(), distInventory());
}

function writeReceipt(file, source, dist, inputs) {
  writeFileSync(file, JSON.stringify({
    schema: SCHEMA,
    consumedBeforeServe: true,
    completeRoot: true,
    site: 'sds',
    source: expected(source),
    members: dist.rows,
    expected: expected(dist),
    ...(inputs ? { browserInputsSha256: inputs } : {}),
  }, null, 2) + '\n');
}

function browserBuildInputs() {
  const values = PUBLIC_BUILD_ENV.map(name => [name, process.env[name] ?? null]);
  const dotenv = CLIENT_ENV_FILES.flatMap(name => {
    const file = path.join('client', name);
    const member = lstatSync(file, { throwIfNoEntry: false });
    if (!member) return [];
    if (!member.isFile() || member.size > FILE_CAP) refuse('client_dotenv_refused');
    return [[name, sha256(readFileSync(file))]];
  });
  const nodeEnv = process.env.NODE_ENV ?? null;
  const configured = values.some(([, value]) => Boolean(value)) || dotenv.length || (nodeEnv && nodeEnv !== 'production');
  return configured ? sha256(JSON.stringify({ values, dotenv, nodeEnv })) : null;
}

function verifyStaticCorpus(dist, canonical) {
  const isStatic = ([name]) => name !== 'index.html' &&
    !['.vite/', 'assets/', 'route-shells/'].some(prefix => name.startsWith(prefix));
  if (JSON.stringify(dist.rows.filter(isStatic)) !== JSON.stringify(canonical.receipt.members.filter(isStatic))) {
    refuse('managed_static_output_drift');
  }
}

async function buildManagedClient(source, canonical, inputs, accept) {
  const staging = mkdtempSync(`${DIST}.preserved-`);
  const backup = path.join(staging, 'before');
  let retainBackup = false;
  try {
    renameSync(DIST, backup);
    retainBackup = true;
    try {
      await buildPreservingArt(() => {
        runNpm(['--prefix', 'client', 'ci', '--include=dev', '--no-audit', '--no-fund'], process.env);
        runNpm(['--prefix', 'client', 'run', 'build'], process.env);
      });
      if (sourceInventory().inventorySha256 !== source.inventorySha256) refuse('publication_source_drift');
      if (browserBuildInputs() !== inputs) refuse('configured_browser_input_drift');
      const dist = distInventory();
      verifyStaticCorpus(dist, canonical);
      accept(dist, staging);
      retainBackup = false;
      return dist;
    } catch (error) {
      rmSync(DIST, { recursive: true, force: true });
      renameSync(backup, DIST);
      retainBackup = false;
      throw error;
    }
  } finally {
    if (!retainBackup) rmSync(staging, { recursive: true, force: true });
  }
}

async function publish(mode) {
  if (mode === '--record') await recordPublication();
  const source = sourceInventory();
  const canonical = readReceipt(RECEIPT, source);
  if (mode === '--reproduce') {
    verifyOutput(distInventory(), canonical);
    await buildForReceipt();
    if (sourceInventory().inventorySha256 !== source.inventorySha256) refuse('publication_source_drift');
  }
  const recording = mode === '--record-configured';
  const inputs = !mode || recording ? browserBuildInputs() : null;
  if (recording && !inputs) refuse('configured_browser_inputs_required');

  let dist;
  let sealed = canonical;
  if (inputs) {
    const previous = distInventory();
    const fromCanonical = previous.inventorySha256 === canonical.receipt.expected?.inventorySha256;
    const configured = recording && fromCanonical ? undefined : readReceipt(CONFIGURED_RECEIPT, source);
    if (!recording && configured.receipt.browserInputsSha256 !== inputs) refuse('configured_browser_input_drift');
    verifyOutput(previous, configured?.receipt.expected?.inventorySha256 === previous.inventorySha256 ? configured : canonical);
    if (!recording) {
      sealed = configured;
      verifyMountedOutput(sealed);
    }
    dist = await buildManagedClient(source, canonical, inputs, (built, staging) => {
      if (recording) {
        const pending = path.join(staging, 'configured.json');
        writeReceipt(pending, source, built, inputs);
        renameSync(pending, CONFIGURED_RECEIPT);
      } else {
        verifyOutput(built, configured);
        verifyMountedOutput(configured);
      }
    });
  } else {
    dist = verifyOutput(distInventory(), canonical);
    if (!mode) verifyMountedOutput(canonical);
  }

  const viteInvoked = Boolean(inputs) || mode === '--record' || mode === '--reproduce';
  console.log(JSON.stringify({
    ok: true,
    viteInvoked,
    ...expected(dist),
    sealedInventorySha256: recording ? dist.inventorySha256 : sealed.receipt.expected.inventorySha256,
    sourceInventorySha256: source.inventorySha256,
    ...(inputs ? { browserInputsSha256: inputs } : {}),
  }));
}

if (import.meta.main) {
  try {
    const [mode, ...extra] = process.argv.slice(2);
    if (extra.length || (mode && !['--record', '--record-configured', '--reproduce', '--verify'].includes(mode))) {
      refuse('publication_mode_refused');
    }
    await publish(mode);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
