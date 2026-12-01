// Policy/extraction helpers for the existing public-copy-check producer. No second CLI.
import { createHash } from 'node:crypto';
import { extname, resolve } from 'node:path';

export const DESTINATIONS = Object.freeze([
  { name: 'Stripe', re: /\bstripe\b(?![\s_./-]*(?:['’]s[\s_./-]*)?atlas\b)/gim, reason: 'Account/payment destination and its own platform rules; Atlas is excluded.' },
  { name: 'Google Play', re: /\bgoogle play\b/gi, reason: 'The merchant/developer account the customer reaches.' },
  { name: 'Apple App Store', re: /\bapple app store\b/gi, reason: 'The developer account the customer reaches.' },
  { name: 'PayPal', re: /\bpaypal\b/gi, reason: 'The customer payment-account destination.' },
  { name: 'X', re: /\bX\b/g, reason: 'The publishing/payout platform, not a formation authority.' },
  { name: 'Mercury', re: /\bmercury\b/gi, reason: 'A partner-bank introduction destination.' },
  { name: 'Relay', re: /\brelay\b/gi, reason: 'A partner-bank introduction destination.' },
]);

const catalog = [
  { id: 'stripe-atlas', name: 'Stripe Atlas', re: /\bstripe(?:['’]s)?[\s_./-]*atlas\b|\b(?:docs\.)?stripe\.com\/(?:[^\s/]+\/)*atlas\b/gi, hosts: ['stripe.com', 'docs.stripe.com'] },
  { id: 'doola', name: 'doola', re: /\bdoola\b/gi, hosts: ['doola.com'] },
  { id: 'firstbase', name: 'Firstbase', re: /\bfirst[\s_-]*base\b/gi, hosts: ['firstbase.io', 'firstbase.com'] },
  { id: 'globalfy', name: 'Globalfy', re: /\bglobal[\s_-]*fy\b/gi, hosts: ['globalfy.com'] },
  { id: 'bizee', name: 'Bizee / Incfile', re: /\bbizee\b|\binc[\s_-]*file\b/gi, hosts: ['bizee.com', 'incfile.com'] },
  { id: 'lovie', name: 'Lovie', re: /\blovie\b/gi, hosts: [] },
  { id: 'wise', name: 'Wise', re: /\bwise\b/gi, hosts: ['wise.com'], ambiguous: true },
  { id: 'payoneer', name: 'Payoneer', re: /\bpayoneer\b/gi, hosts: ['payoneer.com'] },
  { id: 'paddle', name: 'Paddle', re: /\bpaddle\b/gi, hosts: ['paddle.com'], merchant: true },
  { id: 'lemon-squeezy', name: 'Lemon Squeezy', re: /\blemon[\s_-]*squeezy\b/gi, hosts: ['lemonsqueezy.com'] },
  { id: 'gumroad', name: 'Gumroad', re: /\bgumroad\b/gi, hosts: ['gumroad.com'] },
];
const formation = /\b(?:stripe|formation|incorporat\w*|delaware|llc|founders?|registered agent)\b/i;
const merchant = /\b(?:payment|merchant|checkout|subscription|sell(?:ing)?|payout|alternative|instead|provider|account|bank|transfer)\w*\b/i;
const sha = value => createHash('sha256').update(value).digest('hex');
const proseEntities = { nbsp: ' ', amp: '&', quot: '"', apos: "'", rsquo: "'", lsquo: "'", ndash: '-', mdash: '-', lt: '<', gt: '>', colon: ':', tab: '\t', newline: '\n' };
export function normalizeCopy(value, { preserveDashes = false } = {}) {
  return String(value).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code) => {
    if (code[0] !== '#') {
      if (preserveDashes && /^(?:ndash|mdash)$/i.test(code)) return code.toLowerCase() === 'ndash' ? '\u2013' : '\u2014';
      return proseEntities[code.toLowerCase()] ?? all;
    }
    const n = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\ufffd';
  }).normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/[\u2010-\u2015]/g, c => preserveDashes ? c : '-')
    .replace(/[\t\r ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n+/g, '\n').trim();
}
function textOf(html, normalize = normalizeCopy) {
  return normalize(html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(?:br\b|\/(?:p|h[1-6]|li|div|tr|section|dt|dd|td|th)\b)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ''));
}
function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4];
  return out;
}
function strings(value, kind, output, path = '', normalize = normalizeCopy) {
  if (typeof value === 'string') output.push({ kind, text: normalize(value), field: path });
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, kind, output, `${path}[${i}]`, normalize));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) strings(v, kind, output, path ? `${path}.${k}` : k, normalize);
}
function literalValue(token) {
  if (token[0] === '"') { try { return JSON.parse(token); } catch {} }
  return token.slice(1, -1).replace(/\\u\{([\da-f]+)\}|\\u([\da-f]{4})|\\x([\da-f]{2})/gi, (_, a, b, c) => {
    const n = parseInt(a ?? b ?? c, 16); return n <= 0x10ffff ? String.fromCodePoint(n) : '\ufffd';
  }).replace(/\\([nrt'"`\\])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t' }[c] ?? c));
}
const literals = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g;
export const withoutSourceComments = source => source.replace(literals,
  token => token.startsWith('//') || token.startsWith('/*') ? ' '.repeat(token.length) : token);
function scriptStrings(source, output, kind = 'source-string', normalize = normalizeCopy) {
  for (const m of source.matchAll(literals)) {
    if (m[0].startsWith('//') || m[0].startsWith('/*')) continue;
    const before = source.slice(Math.max(0, m.index - 60), m.index);
    const technical = /(?:\bfrom|\bimport|\brequire\s*\(|\bimport\s*\()\s*$/.test(before);
    const value = literalValue(m[0]);
    const key = before.match(/(?:\b([A-Za-z_$][\w$]*)|["']([^"']+)["'])\s*:\s*$/)?.slice(1).find(Boolean);
    const usage = /\bdocument\.getElementById\s*\(\s*$/.test(before) ? 'dom-id'
      : /\.(?:textContent|innerHTML|outerHTML|placeholder|title|alt|ariaLabel)\s*=\s*$/.test(before)
        || /\.setAttribute\s*\(\s*["'](?:placeholder|title|alt|aria-label|content)["']\s*,\s*$/.test(before) ? 'customer-copy'
      : /(?:schema(?:Version|Id)?|contract(?:Id)?|mutationReceipts|\bSCHEMA(?:_VERSION|_ID)?|\bMEASUREMENT_RULE)\s*(?::|=|===|!==|==|!=)\s*$/i.test(before) ? 'schema'
      : /(?:new (?:Error|TypeError)|\.(?:warn|error))\s*\(\s*$/.test(before) ? 'diagnostic' : '';
    output.push({ ...(key && {field:key}), ...(usage && {usage}), kind: technical ? 'package-identifier' : kind, text: /<[a-z][\s\S]*>/i.test(value) ? textOf(value, normalize) : normalize(value), ...(m[0][0] === '`' && { template: true }) });
  }
}
export function extractSalesCopy(source, file, { preserveDashes = false } = {}) {
  const normalize = value => normalizeCopy(value, { preserveDashes });
  const output = [], extension = extname(file).toLowerCase();
  if (extension === '.json') { try { strings(JSON.parse(source), 'machine', output, '', normalize); return output; } catch {} }
  if (['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'].includes(extension)) {
    scriptStrings(source, output, 'source-string', normalize);
    const jsx = withoutSourceComments(source);
    for (const m of jsx.matchAll(/>([^<>]+)</g)) output.push({ kind: 'body', text: textOf(m[1], normalize) });
    return output;
  }
  // Preserve offsets for exact table approvals while excluding unpublished comments.
  source = source.replace(/<!--[\s\S]*?-->/g, comment => ' '.repeat(comment.length));
  const frontmatter = source.match(/^---\s*\n([\s\S]*?)\n---\s*\n/);
  if (frontmatter) {
    if (['.md', '.mdx'].includes(extension)) output.push({ kind: 'metadata', field: 'frontmatter', text: normalize(frontmatter[1]) });
    else scriptStrings(frontmatter[1], output, 'source-string', normalize);
  }
  if (/<[a-z][\s\S]*>/i.test(source)) {
    for (const m of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      const type = attrs(m[1]).type?.toLowerCase();
      if (type === 'application/ld+json' || type === 'application/json') {
        try { strings(JSON.parse(m[2]), type === 'application/ld+json' ? 'json-ld' : 'embedded-json', output, '', normalize); }
        catch { scriptStrings(m[2], output, 'embedded-json', normalize); }
      } else scriptStrings(m[2], output, 'source-string', normalize);
    }
    for (const m of source.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/gi)) output.push({ kind: 'title', text: textOf(m[1], normalize) });
    for (const m of source.matchAll(/<[a-z][^>]*>/gi)) {
      const a = attrs(m[0]);
      for (const key of ['content', 'alt', 'title', 'aria-label', 'placeholder']) if (a[key]) output.push({ kind: 'metadata', field: a.name ?? a.property ?? key, text: normalize(a[key]), sourceStart: m.index });
      for (const key of ['href', 'src']) if (a[key]) {
        let value = normalize(a[key]); try { value = decodeURIComponent(value); } catch {}
        output.push({ kind: 'link', field: key, text: value, sourceStart: m.index });
      }
    }
    let body = source.replace(/^---\s*\n[\s\S]*?\n---\s*\n/, '')
      .replace(/<title\b[^>]*>[\s\S]*?<\/title\s*>/gi, '');
    output.push({ kind: extension === '.svg' ? 'image-text' : 'body', text: textOf(body, normalize) });
    return output;
  }
  output.push({ kind: /email|mail|newsletter/i.test(file) || extension === '.eml' ? 'email' : 'machine', text: normalize(source) });
  return output;
}

const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value && value <= new Date().toISOString().slice(0, 10);
const url = value => { try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password ? u : null; } catch { return null; } };
export function validateCopyPolicy(policy) {
  if (!policy || policy.version !== 1 || !Array.isArray(policy.approvals)) throw new Error('Copy policy requires version:1 and approvals[]');
  for (const a of policy.approvals) {
    if (!['comparison', 'required-notice'].includes(a.kind) || typeof a.file !== 'string' || a.file.startsWith('/') || a.file.split(/[\\/]/).includes('..') || !/^[a-f0-9]{64}$/.test(a.sha256 ?? '') ||
      !['Root', 'operator'].includes(a.approvedBy) || !date(a.reviewedAt) || !url(a.reference) || typeof a.reason !== 'string' || a.reason.trim().length < 12) throw new Error('Copy approval needs exact file/hash, Root/operator review/date/reference and a reason');
    if (a.kind === 'required-notice') {
      if (!['legal', 'licence'].includes(a.requirement?.type) || !url(a.requirement?.source) || !date(a.requirement?.checkedAt) || !/^[a-f0-9]{64}$/.test(a.requirement?.sha256 ?? '') || !normalizeCopy(a.quote ?? '') || !Array.isArray(a.classes) || !a.classes.length || a.classes.some(c => !['competitor-reference', 'solution-deflection', 'cross-brand-legal'].includes(c))) throw new Error('Required notice needs exact quote, explicit classes and legal/licence source/date/hash');
    } else if (!/^[\w-]+$/.test(a.tableId ?? '') || !Number.isInteger(a.ourColumn) || a.ourColumn < 0 || !Array.isArray(a.rows) || !a.rows.length) throw new Error('Comparison approval requires tableId, ourColumn and reviewed rows');
  }
  return policy;
}
function validSource(s, reviewedAt) {
  if (!s || typeof s !== 'object') return false;
  const competitor = catalog.find(c => c.id === s.competitor), u = url(s.url);
  return competitor && u && competitor.hosts.some(h => u.hostname === h || u.hostname.endsWith('.' + h)) && date(s.checkedAt) && s.checkedAt === reviewedAt && /^[a-f0-9]{64}$/.test(s.sha256 ?? '');
}
function approvedScopes(source, file, policy, site) {
  const accepted = [];
  for (const a of policy?.approvals ?? []) {
    if (resolve(a.file) !== resolve(file) || a.sha256 !== sha(source)) continue;
    if (a.kind === 'required-notice') { accepted.push({ ...a, quote: normalizeCopy(a.quote) }); continue; }
    const tables = [...source.matchAll(/<table\b[^>]*>[\s\S]*?<\/table\s*>/gi)].filter(m => attrs(m[0].slice(0, m[0].indexOf('>') + 1)).id === a.tableId);
    if (tables.length !== 1) continue;
    const table = tables[0], tableText = textOf(table[0]);
    const tableCopy = extractSalesCopy(table[0], file).map(s => s.text).join('\n');
    const compared = catalog.filter(c => new RegExp(c.re.source, 'i').test(tableCopy)).map(c => c.id);
    if (/\batlas\b/i.test(tableText) && formation.test(tableText) && !compared.includes('stripe-atlas')) compared.push('stripe-atlas');
    const headings = [...(table[0].match(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/i)?.[1] ?? '').matchAll(/<th\b[^>]*>([\s\S]*?)<\/th\s*>/gi)].map(m => textOf(m[1]));
    const ownHeading = { ein: /^EIN\.LLC\b/i, samedaydesk: /^SameDayDesk\b/i, neomorphic: /^Neomorphic\b/i }[site] ?? /^(?:EIN\.LLC|SameDayDesk|Neomorphic)\b/i;
    if (!ownHeading.test(headings[a.ourColumn] ?? '')) continue;
    const rows = [...table[0].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)].filter(m => /<td\b/i.test(m[1]));
    if (rows.length !== a.rows.length) continue;
    const valid = rows.every((r, i) => {
      const approved = a.rows[i], cells = [...r[1].matchAll(/<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)\s*>/gi)].map(m => textOf(m[1]));
      return approved && approved.winner === 'us' && normalizeCopy(approved.text ?? '') === textOf(r[1]) && cells[a.ourColumn] && !/\b(?:varies|contact us|tbd|n\/?a)\b/i.test(cells[a.ourColumn]) &&
        normalizeCopy(approved.ourValue ?? '') === cells[a.ourColumn] && typeof approved.edge === 'string' && approved.edge.trim().length >= 8 &&
        Array.isArray(approved.sources) && approved.sources.length && approved.sources.every(s => validSource(s, a.reviewedAt)) && compared.every(id => approved.sources.some(s => s.competitor === id));
    });
    if (valid) accepted.push({ ...a, quote: textOf(table[0]), start: table.index, end: table.index + table[0].length });
  }
  return accepted;
}
function scopeFor(scopes, segment, match, cls) {
  for (const a of scopes) {
    if (a.kind === 'required-notice' && !a.classes.includes(cls)) continue;
    if (a.kind === 'comparison' && cls !== 'competitor-reference') continue;
    if (a.kind === 'comparison' && segment.kind === 'link' && segment.sourceStart >= a.start && segment.sourceStart < a.end) return a;
    if (a.kind === 'comparison' && segment.kind !== 'body') continue;
    const start = segment.text.indexOf(a.quote);
    if (start >= 0 && segment.text.indexOf(a.quote, start + 1) < 0 && match.index >= start && match.index + match[0].length <= start + a.quote.length) return a;
  }
  return null;
}
const deflections = [
  /\b(?:do|should) you (?:really |even )?(?:need|buy|pay for) (?:an? |the |our |this )?(?:us (?:company|llc)|u\.s\. (?:company|llc)|llc|company formation|formation (?:package|service)|our (?:service|solution)|this (?:service|subscription))\b/gi,
  /\b(?:skip|avoid) (?:an? |the |our |this )?(?:llc|us company|u\.s\. company|company formation|formation package|subscription|our service|incorporating)\b/gi,
  /\b(?:you (?:do not|don't|don’t|may not) need|you (?:should not|shouldn't|shouldn’t) pay for|do not buy|don't buy|do not pay for|don't pay for) (?:an? |the |our |this )?(?:llc|us (?:company|llc)|u\.s\. (?:company|llc)|company formation|formation (?:package|service)|our (?:service|solution)|subscription|one\b)\b/gi,
  /\b(?:go|buy|shop|look) elsewhere\b|\b(?:use|choose|hire|buy from|go with|switch to|try) (?:someone else|another (?:provider|agency|service)|a (?:different|competing|third-party) (?:provider|agency|service))\b/gi,
  /\b(?:use|open|choose|try|sign up for|switch to)\b[^.!?\n]{0,120}\b(?:instead of|rather than)\s+(?:(?:paying for|buying|using|forming|starting)\s+)?(?:us\b|our (?:(?:company |llc )?formation(?: package| service)?|service|solution|package|maintenance|repair|subscription)|an? (?:us company|llc))\b/gi,
  /\b(?:straight talk|be honest with yourself|neutral takeaways)\b/gi,
];
export function checkSolutions(source, file, policy = null, site = '') {
  const findings = [], accepted = [], scopes = approvedScopes(source, file, policy, site);
  const segments = extractSalesCopy(source, file);
  for (const segment of segments) {
    if (!segment.text) continue;
    // A bare module coordinate used by import/require is an integration, not a sales recommendation.
    // Network URLs are never admitted by this technical scope.
    if (segment.kind === 'package-identifier' && /^(?:@[a-z0-9._-]+\/)?[a-z0-9._/-]+$/i.test(segment.text)) {
      accepted.push({ kind: 'technical-import', identifier: segment.text, reason: 'A bare import/require module coordinate is implementation, not a sales alternative.' });
      continue;
    }
    for (const d of DESTINATIONS) if (new RegExp(d.re.source, d.re.flags).test(segment.text)) accepted.push({ kind: 'destination', name: d.name, surface: segment.kind, reason: d.reason });
    const emit = (cls, match, provider) => {
      const allowance = scopeFor(scopes, segment, match, cls);
      if (allowance) { accepted.push({ kind: allowance.kind, surface: segment.kind, reason: allowance.reason, reference: allowance.reference }); return; }
      findings.push({ cls, level: 'block', quote: match[0].replace(/\s+/g, ' ').slice(0, 120), surface: segment.kind, ...(segment.field && { field: segment.field }), ...(provider && { provider }) });
    };
    for (const c of catalog) for (const m of segment.text.matchAll(c.re)) {
      const around = segment.text.slice(Math.max(0, m.index - 100), m.index + m[0].length + 100);
      if (c.ambiguous && (/^wise (?:choice|decision|use|to)\b/i.test(segment.text.slice(m.index)) || /\bbe $/i.test(segment.text.slice(0, m.index))) && !/^wise\.com/i.test(segment.text.slice(m.index))) continue;
      if (c.ambiguous && m[0] === 'wise' && !merchant.test(around) && !/wise\.com/i.test(segment.text)) continue;
      if (c.merchant && !merchant.test(around) && !/paddle\.com/i.test(segment.text) && (segment.kind === 'package-identifier' || m[0] === 'paddle')) continue;
      emit('competitor-reference', m, c.id);
    }
    for (const m of segment.text.matchAll(/\batlas\b/gi)) {
      const around = segment.text.slice(Math.max(0, m.index - 200), m.index + 200);
      const technicalAtlas = /\bmongodb[\s_/-]+$/i.test(segment.text.slice(0, m.index));
      if (!technicalAtlas && formation.test(around) && !/stripe(?:['’]s)?[\s_./-]*atlas/i.test(around) && segment.kind !== 'package-identifier') emit('competitor-reference', m, 'stripe-atlas');
    }
    for (const re of deflections) for (const m of segment.text.matchAll(re)) emit('solution-deflection', m);
    // A named outside option offered "instead" is a deflection even without "of us".
    for (const m of segment.text.matchAll(/\b(?:open|use|choose|try|get|sign up for)\b[^.!?\n]{0,160}\b(?:instead|rather than)\b/gi)) {
      if (/\bour (?:free |smaller |paid )?(?:check|tool|service|solution|plan)\b/i.test(m[0])) continue;
      if (catalog.some(c => new RegExp(c.re.source, 'i').test(m[0])) || /\b(?:another|elsewhere|alternative|third.party)\b/i.test(m[0])) emit('solution-deflection', m);
    }
  }
  return { findings, accepted,
    allowsRequiredNotice(text, match, cls) {
      const a = scopeFor(scopes.filter(s => s.kind === 'required-notice'), { kind: 'body', text }, match, cls);
      if (!a) return false;
      accepted.push({ kind: a.kind, reason: a.reason, reference: a.reference, cls }); return true;
    },
  };
}

// Legacy copy rules apply to prose, not typed wire values. Each acceptance is
// limited to one matching token/class; the solutions-first classes never call it.
const proseField = /(?:^|\.)(?:description|title|body|subject|summary|label|text|html|message|objective)(?:\[\d+\])?$/i;
const wireSchema = /^pilot(?:[./][a-z0-9]+(?:[-_][a-z0-9]+)*)+(?:\.v\d+|\/v\d+)$/;
const recordId = /^(?:N-(?:BTY|LAB)-\d+|H15-[A-Z]+)$/;
const repoRef = /^[a-zA-Z0-9_.-]+\/pilot(?:-[a-zA-Z0-9_.-]+)?(?:@[a-f0-9]{40})?$/;
const relativeFile = /^(?!\/|.*(?:^|\/)\.\.(?:\/|$))[a-zA-Z0-9_.@-]+(?:\/[a-zA-Z0-9_.@-]+)*\.(?:m?js|cjs|json|md|txt|py|tgz|tar\.gz|zip)$/;
const archiveName = /^(?:\/?downloads\/[^\s?#]+\/)?(?:@?[a-z0-9_.-]+\/)?pilot-[a-z0-9_.-]+(?:\.tgz|\.tar\.gz|\.zip)$/;
function pathParts(field) { return field.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean); }
function valueAt(root, parts) { return parts.reduce((v, p) => v?.[p], root); }
export function legacyTechnicalScope(segment, match, cls, source) {
  const { text, field = '', usage = '' } = segment;
  if (!['internal-name', 'workbench', 'unfinished-action', 'status-confession'].includes(cls) || proseField.test(field)) return null;
  const leaf = pathParts(field).at(-1) ?? '';
  if (cls === 'workbench' && usage === 'dom-id' && /^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(text))
    return 'Literal DOM identifier in document.getElementById, not displayed copy.';
  if (cls === 'workbench' && segment.kind === 'metadata' && field === 'placeholder') {
    try {
      const packet = JSON.parse(text);
      if (packet && !Array.isArray(packet) && Object.keys(packet).length === 2 &&
          typeof packet.kind === 'string' && /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9-]*){2,}$/.test(packet.kind) &&
          Number.isSafeInteger(packet.version) && packet.version > 0)
        return 'JSON packet example with a namespaced kind and numeric version only; no prose fields.';
    } catch {}
  }
  const typed = /^(?:schema|schemaVersion|schemaId|contract|contractId|mutationReceipts)$/i.test(leaf) || usage === 'schema';
  if (cls === 'internal-name' && typed && wireSchema.test(text)) return 'Typed versioned wire-schema identifier.';
  if (cls === 'internal-name' && /(?:repository|sourceRepository|source|^pins\.)/i.test(field) && repoRef.test(text)) return 'Source repository coordinate, optionally bound to an exact Git commit.';
  if (cls === 'internal-name' && /^packageName$/i.test(leaf) && /^@?[a-z0-9][a-z0-9_.\/-]*$/.test(text) && !text.includes('..')) return 'Typed package coordinate, not a product description.';
  if (cls === 'internal-name' && /^archive$/i.test(leaf) && archiveName.test(text)) return 'Typed immutable archive name/path.';
  if (cls === 'internal-name' && /^(?:id|trialId|taskId|submissionId|obligationId)$/i.test(leaf) &&
      (recordId.test(text) || /^(?:obligation|submission):(?:N-(?:BTY|LAB)-\d+|H15-[A-Z]+):[a-zA-Z0-9_:.,-]+$/.test(text))) return 'Typed record/obligation identifier; no prose accepted.';
  if (cls === 'workbench' && /^(?:runnableAdapterId|runnableAdapters)$/i.test(field.replace(/\[\d+\]/g, '').split('.').at(-1)) && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(text)) return 'Typed runnable-adapter identifier.';
  if (cls === 'workbench' && /^(?:handoff|forbidden)$/i.test(field.replace(/\[\d+\]/g, '').split('.').at(-1)) && relativeFile.test(text)) return 'Typed relative source/member path.';
  if (cls === 'unfinished-action' && /Path$/.test(leaf)) {
    try { const u = new URL(text); if (u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && !/\s/.test(text)) return 'Typed HTTPS protocol endpoint, not a purchase CTA.'; } catch {}
  }
  if (cls === 'workbench' && /\.required\[\d+\]$/.test(field) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(text)) {
    try { const doc = JSON.parse(source), schemaPath = pathParts(field).slice(0, -2), schema = valueAt(doc, schemaPath);
      if (schema?.type === 'object' && Object.hasOwn(schema.properties ?? {}, text)) return 'JSON Schema required-property token with a corresponding property.';
    } catch {}
  }
  if (cls === 'internal-name' && /(?:acceptance|consideration)(?:\[\d+\])?$/.test(field) && recordId.test(match[0])) {
    try { const doc = JSON.parse(source), records = Array.isArray(doc.bounties) ? doc.bounties : [doc];
      if (records.some(r => r.id === match[0] && (r.lifecycle || r.round))) return 'Reference to a declared record ID in its formal acceptance/consideration data.';
    } catch {}
  }
  if (cls === 'status-confession' && leaf === 'consideration') {
    try { const record = valueAt(JSON.parse(source), pathParts(field).slice(0, -1));
      if (recordId.test(record?.id ?? '') && record.state === 'staged' && match[0] === `${record.state} state`)
        return 'Formal consideration references its declared record-state enum; the financial condition stays exact.';
    } catch {}
  }
  if (cls === 'status-confession' && usage === 'diagnostic' && /^meta-schema not available$/.test(text)) return 'Schema-validator runtime diagnostic, not service availability copy.';
  if (cls === 'internal-name' && match[0] === 'Pilot' && /^(?:sourceLicense|notes)(?:\[\d+\])?$/.test(field) &&
      (/^MIT \(Pilot-authored sample files; see SOURCE-NOTICE\.txt \/ LICENSE\)$/.test(text) || /^Pilot-authored sample files are MIT; see LICENSE, LICENSING\.md, and SOURCE-NOTICE\.txt\. Dependencies keep their own licenses\.$/.test(text))) return 'Exact existing SPDX/sample-file licence attribution.';
  // Text sources retain only syntax-delimited technical references. No whole
  // Markdown/body/filename exemption, and no arbitrary prose in code delimiters.
  if (!field && ['machine', 'body'].includes(segment.kind)) {
    for (const token of text.matchAll(/`([^`\n]+)`/g)) if (match.index > token.index && match.index + match[0].length <= token.index + token[0].length && (wireSchema.test(token[1]) || recordId.test(token[1]))) return 'Inline-code wire/record identity with strict syntax.';
    for (const pin of text.matchAll(/(?:\(Pilot [a-f0-9]{40}\)|(?:Imported from )?Pilot(?: adapter lineage)? pin(?: referenced for this composition)?:\s*[a-f0-9]{40})/g)) if (match.index >= pin.index && match.index < pin.index + pin[0].length) return 'Source-lineage label directly bound to a 40-hex Git pin.';
    if (/SOURCE NOTICE/i.test(text) && /\bMIT\b/.test(text) && /\bLICENSE\b/.test(text) && match[0] === 'Pilot' &&
      /^Pilot-authored\s+(?:files|sample files|normalized output|labelled\s+fixtures)\b/.test(text.slice(match.index))) return 'Retained source-notice authorship under its existing MIT/sample scope.';
  }
  return null;
}
export function legacyAssetPathScope(source, file) {
  try { const d = JSON.parse(source);
    if (typeof (d.package ?? d.packageName) === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(d.package ?? d.packageName) && file.split('/').includes(d.package ?? d.packageName) &&
      (/^[a-f0-9]{64}$/.test(d.sha256 ?? '') && Number.isSafeInteger(d.bytes) || d.claimAuthority === 'none' && (d.execute === false || d.posted === false))) return 'Declared package provenance/member/status resource; its prose is still checked.';
    const archive = typeof d.archive === 'object' ? d.archive : d;
    if (/^[a-f0-9]{64}$/.test(archive?.sha256 ?? '') && Number.isSafeInteger(archive?.bytes) &&
      typeof (archive.url ?? archive.archive) === 'string' && /\.(?:tar\.gz|tgz|zip)$/.test(archive.url ?? archive.archive)) return 'Hash/byte-bound immutable archive descriptor resource; its prose is still checked.';
  } catch {}
  if (/SOURCE NOTICE/i.test(source) && /\b[a-f0-9]{40}\b/.test(source) && /(?:claimAuthority: none|Sample license)/i.test(source)) return 'Source-lineage/notice resource with retained exact Git pins; its prose is still checked.';
  return null;
}
