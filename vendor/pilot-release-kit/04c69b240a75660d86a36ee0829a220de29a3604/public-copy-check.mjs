#!/usr/bin/env node
// Public copy check: finds text on a customer-facing page that reports our own
// state or process instead of selling. Rules: overview/grand-phase/06-SELLING-RULES.md
//
//   node public-copy-check.mjs [--site neomorphic|samedaydesk|ein] [--json] [--strict-prose] <file-or-dir>...
//
// Reads rendered/hidden copy, metadata, structured/machine files and copy-producing
// source. COPY-CHECK.md defines inputs and reviewed scopes. Exit 1 on blocking copy.
// Legal pages (terms, privacy, disclosures) and long-form guides are exempt from
// the "warn" classes: they are where limits and explanations belong.

import {readFile, readdir, stat} from 'node:fs/promises';
import {extname, join, resolve, relative, isAbsolute} from 'node:path';
import {checkSolutions, validateCopyPolicy, extractSalesCopy, withoutSourceComments, legacyTechnicalScope, legacyAssetPathScope} from './copy-solutions.mjs';

const args = process.argv.slice(2);
const json = args.includes('--json');
const strictProse = args.includes('--strict-prose');
const siteAt = args.indexOf('--site');
const site = siteAt >= 0 ? args[siteAt + 1] : '';
const policyAt = args.indexOf('--policy');
const inputs = args.filter((a, i) => !a.startsWith('--') && (siteAt < 0 || i !== siteAt + 1) && (policyAt < 0 || i !== policyAt + 1));
if (!inputs.length) {
  console.error('Usage: node public-copy-check.mjs [--site neomorphic|samedaydesk|ein] [--json] [--strict-prose] [--policy reviewed-scopes.json] <file-or-dir>...');
  process.exit(2);
}
let policy = null;
if (policyAt >= 0) {
  try { policy = validateCopyPolicy(JSON.parse(await readFile(args[policyAt + 1], 'utf8'))); }
  catch (error) { console.error('Invalid public-copy policy: ' + error.message); process.exit(2); }
}

// block: must never ship. warn: rewrite or move unless the sentence helps the visitor decide.
const rules = [
  {cls: 'long-dash', level: 'block', strict: true, re: /[\u2013\u2014]/g},
  {cls: 'price-format', level: 'block', strict: true, re: /\$\s*\d[\d,]*(?:\.\d+)?/g},
  {cls: 'internal-name', level: 'block', re: /\b[Pp]ilot\b(?!\/[a-z0-9]| (?:program|project|customer))|\bAlpha (?:desk|hunt|round)\b|\bN-(?:LAB|BTY)-\d+\b|\bH15-BEE\b|\bSol handoff\b|\b(?:lane|gate|stage) [A-Z]\d?\b|\bowner QA\b|\bprivate controller\b/g},
  // Workbench language: how we work inside, never what a customer buys. Legal pages and guides are exempt.
  {cls: 'workbench', level: 'block', customer: true, re: /\bconfigured workbench\b|\bhand-?offs?\b|\b(?:internal|operator|controller|release|source|workbench)(?:[\t -]+[a-z]+){0,3}[\t -]+human review\b|\bhuman review[\t -]+(?:gate|waiver|pass|packet|sweep)\b|\bhuman review(?:[\t -]+[a-z]+){0,3}[\t -]+(?:internal|operator|controller|release|workbench)\b|\bdoes not host a public board API\b|\boperator (?:handoff|queue|review)\b/gi},
  // An offer that cannot be bought on the page (selling rules 6d).
  {cls: 'unfinished-action', level: 'block', customer: true, re: /(?<!did not )\bAsk for it\b|\bwait-?list\b|\bRequest access\b|\bjoin the queue\b/gi},
  {cls: 'cross-brand-legal', level: 'block', sites: ['samedaydesk', 'ein'], re: /\bNeomorphic LLC\b|\bportfolio (?:product|service|boundary)\b|\btrade name or DBA\b/g},
  {cls: 'status-confession', level: 'block', re: /\bnot (?:yet )?(?:launched|established|published|available)\b|\bin build\b|\bcoming soon\b|\bprice hypothes[ie]s\b|\binternal (?:prototype|candidate|research preview)\b|\bno live (?:listings|liquidity|offers)\b|\bzero admitted\b|\bzeroes remain visible\b|\b(?:demand|revenue|use) (?:is|remains?|are) unproved\b|\bexternal paid demand\b|\bnot a (?:product|second storefront)\b|\bstaged (?:surface|state|experiment)\b/gi},
  {cls: 'zero-counter', level: 'block', re: /(?:^|\n)\s*0\s*\n\s*(?:External|Externally|live|paid|admitted)[^\n]{0,60}/g},
  {cls: 'evidence-vocabulary', level: 'warn', re: /\bevidence class(?:es)?\b|\bkill condition\b|\bexternal[- ]attributable\b|\bsponsored (?:trial|evidence|review|activity)\b|\brecruited (?:validation|customer)\b|\bowner proof\b|\bbuyer demand\b|\bsynthetic[- ](?:kit|fixture)\b|\bfirst-party (?:records|tests)\b|\bsource class\b/gi},
  {cls: 'negative-self-definition', level: 'warn', re: /\b(?:Neomorphic|SameDayDesk|EIN\.LLC|we|this (?:page|site|service|desk|branch)|it) (?:is|are) not (?:a|an|the) [a-z -]{3,60}|\bdoes not (?:hold|establish|prove|imply|represent|claim|launch|freeze|start)\b|\bnot (?:a|an) (?:bank|custodian|marketplace|payment network|certification authority|job board|promise|guarantee|certificate|legal)\b/gi},
  {cls: 'process-jargon', level: 'warn', re: /\bbounded (?:scope|purpose|operation|launch|learning|route count|validation|public)\b|\bacceptance (?:condition|check)s?\b|\bdocket\b|\bhypothes[ie]s\b|\bfixture\b|\battribution chain\b|\bauthority boundary\b/gi},
];

const exts = new Set(['.html', '.htm', '.txt', '.md', '.mdx', '.astro', '.tsx', '.jsx', '.json', '.svg', '.js', '.mjs', '.cjs', '.ts', '.eml', '.yaml', '.yml']);
const exempt = /(?:^|[/_.-])(?:terms|privacy|disclosures|legal|guides?|blocked|reports?|docs|research)(?:[/_.-]|$)/i;
const publicRoot = resolve(process.env.RELEASE_ROOT ?? process.cwd());
const publicPath = file => {
  const path = relative(publicRoot, file).replace(/\\/g, '/');
  return path === '..' || path.startsWith('../') || isAbsolute(path) ? null : path;
};

const toText = (source) => source
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<(script|style|svg|template)\b[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<(?:br|\/p|\/h[1-6]|\/li|\/div|\/tr|\/section|\/dt|\/dd|\/a|\/button|\/td|\/th)[^>]*>/gi, '\n')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&(#x[0-9a-f]+|#\d+|nbsp|amp|quot|apos|rsquo|lsquo|ndash|mdash);/gi, (entity, code) => {
    const named = {nbsp: ' ', amp: '&', quot: '"', apos: "'", rsquo: "'", lsquo: "'", ndash: '\u2013', mdash: '\u2014'};
    if (code[0] !== '#') return named[code.toLowerCase()] ?? entity;
    const value = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : '\ufffd';
  })
  .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');

// JS/TS identifiers and JSON keys are implementation, not customer prose. Use
// the same extractor as the new classes, retaining punctuation for strict prose.
const sourceExtensions = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.astro']);
const withoutExpressions = text => {
  let previous;
  do { previous = text; text = text.replace(/\$?\{[^{}]*\}/g, ''); } while (text !== previous);
  return text.replace(/\{[^]*$/, '').replace(/^[^]*\}/, '');
};
const legacyCopy = (source, file) => {
  const extension = extname(file).toLowerCase();
  const extracted = extractSalesCopy(source, file, { preserveDashes: true });
  if (sourceExtensions.has(extension) || extension === '.json') {
    return extracted.filter(s => !['package-identifier', 'link'].includes(s.kind) && (s.kind !== 'body' || /\.(?:tsx|jsx|astro)$/i.test(file)))
      .map(s => ({ ...s, text: s.kind === 'body' && sourceExtensions.has(extension) ? withoutExpressions(s.text)
        : s.template ? s.text.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '') : s.text }));
  }
  // Keep non-displayed executable literals out of prose, but include direct
  // customer text/HTML/attribute sinks using the same source extractor.
  return [{ kind: 'body', text: toText(source) }, ...extracted.filter(s =>
    ['metadata', 'json-ld', 'embedded-json'].includes(s.kind) || s.usage === 'customer-copy')
    .map(s => ({ ...s, text: s.template ? s.text.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '') : s.text }))];
};

const walk = async (p) => {
  if (publicPath(p)?.split('/').includes('node_modules')) return [];
  const s = await stat(p);
  if (s.isFile()) return exts.has(extname(p).toLowerCase()) ? [p] : [];
  const out = [];
  for (const name of await readdir(p)) {
    if (name === 'node_modules' || (name.startsWith('.') && !['.public-first-render', '.well-known'].includes(name))) continue;
    out.push(...await walk(join(p, name)));
  }
  return out;
};

const files = (await Promise.all(inputs.map((i) => walk(resolve(i))))).flat();
if (!files.length) { console.error('No supported public-copy input files'); process.exit(2); }
const report = [];
const totals = {};
const acceptedScopes = [];
for (const file of files) {
  const source = await readFile(file, 'utf8');
  const markup = (sourceExtensions.has(extname(file).toLowerCase()) ? withoutSourceComments(source) : source)
    .replace(/<!--[\s\S]*?-->/g, '');
  const path = publicPath(file);
  const copy = legacyCopy(source, file);
  const solutions = checkSolutions(source, file, policy, site);
  const soft = path !== null && exempt.test(path);
  const findings = [];
  for (const rule of rules) {
    if (rule.strict && !strictProse) continue;
    if (rule.sites && site && !rule.sites.includes(site)) continue;
    if (rule.sites && !site) continue;
    if (soft && (rule.level === 'warn' || rule.customer)) continue;
    if (rule.cls === 'cross-brand-legal' && path !== null && /(?:^|[/_.-])(?:terms|privacy)(?:[/_.-]|$)/i.test(path)) continue;
    for (const segment of copy) for (const m of segment.text.matchAll(rule.re)) {
      if (rule.cls === 'cross-brand-legal' && solutions.allowsRequiredNotice(segment.text, m, rule.cls)) continue;
      const technical = legacyTechnicalScope(segment, m, rule.cls, source);
      if (technical) { acceptedScopes.push({file, kind:'technical-value', cls:rule.cls, field:segment.field ?? null, reason:technical}); continue; }
      findings.push({cls: rule.cls, level: rule.level, quote: m[0].replace(/\s+/g, ' ').trim().slice(0, 120), surface: segment.kind, ...(segment.field && {field: segment.field})});
      totals[rule.cls] = (totals[rule.cls] || 0) + 1;
    }
  }
  // Route names count as copy: an internal page name in a path or a link fails.
  const internalRoute = /\/(?:operator-handoff|qualified-route|review-preview|signed-agent-sprint|task-square|town-square|work-board|shared-task|outside-operator-first-job|exchange-townsquare|external-job-intake|contributor-desk)\b/;
  if (path !== null && internalRoute.test('/' + path)) {
    const technical = legacyAssetPathScope(source, path);
    if (technical) acceptedScopes.push({file, kind:'technical-asset-path', cls:'internal-route', reason:technical});
    else findings.push({cls: 'internal-route', level: 'block', quote: ('/' + path).match(internalRoute)[0]});
  }
  for (const finding of solutions.findings) {
    findings.push(finding);
    totals[finding.cls] = (totals[finding.cls] || 0) + 1;
  }
  for (const accepted of solutions.accepted) acceptedScopes.push({file, ...accepted});
  for (const m of markup.matchAll(/href="([^"]*)"/g)) {
    const hit = m[1].match(internalRoute);
    if (hit) findings.push({cls: 'internal-route', level: 'block', quote: m[1].slice(0, 120)});
  }
  // A priced offer's action that opens an email draft.
  for (const m of markup.matchAll(/<a\b[^>]*href="mailto:([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const words = toText(m[2]);
    if (/\b(?:order|buy|start|request|ask for|get started|purchase|subscribe|apply|book)\b/i.test(words) || /subject=[^"&]*\border\b/i.test(m[1])) {
      findings.push({cls: 'unfinished-action', level: 'block', quote: `mailto:${m[1].slice(0, 60)} ${words.slice(0, 50)}`});
    }
  }
  for (const f of findings) if (f.cls === 'internal-route' || (f.cls === 'unfinished-action' && f.quote.startsWith('mailto:'))) totals[f.cls] = (totals[f.cls] || 0) + 1;
  if (findings.length) report.push({file, public_path: path, block: findings.filter((f) => f.level === 'block').length, warn: findings.filter((f) => f.level === 'warn').length, findings});
}

const blocked = report.reduce((n, r) => n + r.block, 0);
if (json) {
  console.log(JSON.stringify({site, files: files.length, files_with_findings: report.length, totals, report,
    policy_version: 'solutions-first-v1', kit: process.env.RELEASE_KIT_COMMIT ?? null,
    accepted_scopes: [...new Map(acceptedScopes.map(s => [JSON.stringify(s), s])).values()]}, null, 2));
} else {
  report.sort((a, b) => (b.block - a.block) || (b.warn - a.warn));
  for (const r of report) {
    console.log(`${String(r.block).padStart(3)} block ${String(r.warn).padStart(3)} warn  ${r.file}`);
  }
  console.log(`\n${files.length} files, ${report.length} with findings. ${JSON.stringify(totals)}`);
}
process.exit(blocked ? 1 : 0);
