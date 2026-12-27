import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument, publicLink } from '../../lib/free-check-v2/facts.js';
import { evaluateReport, RULES } from '../../lib/free-check-v2/rules.js';
import { collectObservation, normalizeInput, runFreeCheck, AGENTS } from '../../lib/free-check-v2/probe.js';
import { parseX402Challenge } from 'agent-payment-integrity';
const url = 'https://business.example/';
const html = `<!doctype html><html lang="en"><head><title>A useful service for teams</title><meta name="description" content="Useful work with a public price"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="canonical" href="${url}"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Useful","url":"${url}"}</script></head><body><h1>Useful work for your business</h1><p>Built for teams. Buy this service for 99 USD. ${'Public service facts and useful buyer information. '.repeat(50)}</p><a href="/pricing">Pricing</a><a href="/contact">Contact</a><a href="/book">Book a visit</a><form><label for="email">Email</label><input id="email" type="email"></form><img src="/decoration.svg" alt=""></body></html>`;
const response = (body = html, extra = {}) => ({ ok: true, status: 200, body, finalUrl: url, contentType: 'text/html', headers: {}, redirects: [], oversize: false, ...extra });
function observation(body = html) { return { url, page: response(body), document: analyzeDocument(body, url), probes: {}, policies: [], bots: [], timingMs: 100 }; }

const finding = (body, id) => evaluateReport(observation(body)).checks.find((item) => item.id === id);
const history = '<table><tr><th>Ticker</th><th>Close</th></tr><tr><td>ABC</td><td>2024-01-15 $4.25</td></tr></table>';
const reference = '<a href="https://data.example/archive">Daily quote history</a>';

test('freshness reads labelled dates across inline tags and reports each calendar day once', () => {
  const update = '<p>Page last <em>updated:</em> <strong>2024-02-29</strong> (UTC)</p>';
  const markup = '<script type="application/ld+json">{"@type":"Article","dateModified":"2024-02-29","datePublished":"2024-02-29"}</script>';
  for (const body of [update, markup, markup + update + '<time datetime="2024-02-29T08:00:00Z"></time>',
    '<p>Published on <b>2024-02-29</b></p>', '<p>Last modified: <span>2024-</span>02-29</p>']) {
    const check = finding(history + body, 'freshness');
    assert.equal(check.status, 'pass');
    assert.deepEqual(check.evidence, [{ kind: 'dates', value: '2024-02-29', url }]);
  }
  const time = '<time datetime="2023-07-01T23:30:00-04:00">July</time>';
  assert.equal(finding(time, 'freshness').status, 'pass');
  assert.deepEqual(observation(markup + time).document.dates, ['2024-02-29', '2023-07-01T23:30:00-04:00']);
});

test('freshness separates page labels from dates attributed to other sources', () => {
  const citations = '<p>See the exchange, last updated 2024-04-17, for prices.</p>' +
    '<p>Sources: <a href="/data">Rates, modified 2024-03-01</a>; survey published on 2023-11-10.</p>';
  assert.deepEqual(observation(citations).document.dates, []);
  const footer = '<footer>Research notes · Last updated 2024-05-02.</footer>';
  assert.deepEqual(observation(citations + footer).document.dates, ['2024-05-02']);
  const labels = '<p>Published 2024-01-10. This page was last updated on 2024-05-02.</p>';
  assert.deepEqual(observation(labels + citations).document.dates, ['2024-01-10', '2024-05-02']);
});

test('freshness skips historical, unrelated, concealed and impossible dates', () => {
  const date = 'Updated <time datetime="2024-05-01">2024-05-01</time>';
  for (const body of [history, `<table><tr><td>${date}</td></tr></table>`, '<p>Updated</p><p>2024-05-01</p>', '<p>Event on 2024-05-01</p>',
    `<nav>${date}</nav>`, `<div role="navigation">${date}</div>`, `<script>${date}</script>`,
    `<div hidden>${date}</div>`, `<p aria-hidden="true">${date}</p>`, `<div style="display:none">${date}</div>`,
    '<p>Last updated: 2023-02-29</p>', '<time datetime="2024-04-31"></time>',
    '<script type="application/ld+json">{"@type":"Article","dateModified":"2024-02-30"}</script>']) {
    const check = finding(body, 'freshness');
    assert.equal(check.status, 'upgrade', body);
    assert.match(check.fix, /Updated/i);
    assert.doesNotMatch(check.detail, /nothing.*dated/i);
  }
});

test('purchase leaves market quotes unmeasured and keeps the rest of the report', () => {
  const report = evaluateReport(observation(history + reference));
  const check = report.checks.find((item) => item.id === 'purchase');
  assert.equal(check.status, 'unknown');
  assert.equal(check.fix, null);
  assert.equal(check.offer, null);
  assert.ok(report.summary.notMeasured.some((item) => item.id === 'purchase' && item.points === 6));
  assert.equal(report.summary.topFixes.some((item) => item.id === 'purchase'), false);
  assert.equal(report.checks.find((item) => item.id === 'offers').status, 'problem');
  assert.equal(finding('<table><tr><td>2024-01-15</td><td>$7</td></tr></table>' + reference, 'purchase').status, 'unknown');
  assert.equal(finding('<p>The stock closed at $7</p>' + reference, 'purchase').status, 'unknown');
  assert.notEqual(finding(history + '<a href="/buy">Buy now</a>', 'purchase').status, 'pass');
  assert.equal(finding('<p>Field notes</p>', 'purchase').status, 'problem');
});

test('purchase requires a buyer action and can recover a real offer after market data', () => {
  for (const label of ['Quote history', 'Get quote history', 'History', 'Country', 'Notebook', 'Workshop', 'Restart']) {
    assert.equal(finding(`<p>Plan $18</p><a href="/info">${label}</a>`, 'purchase').status, 'problem', label);
  }
  for (const [price, label] of [['$18', 'Request a quote'], ['25 USD', 'Get a free quote'], ['Free trial', 'Try now']]) {
    const check = finding(history + reference + `<p>${price}</p><a href="/order">${label}</a>`, 'purchase');
    assert.equal(check.status, 'pass');
    assert.deepEqual(check.evidence.map((item) => item.value), [price, `${label}: ${url}order`]);
  }
  assert.equal(finding('<table><tr><td>Kit</td><td>£12</td><td><a href="/cart">Buy now</a></td></tr></table>', 'purchase').status, 'pass');
  const reprint = '<p>Buy a reprint for $39.</p><a href="/buy">Buy a reprint</a>';
  assert.equal(finding(history + reference + reprint, 'purchase').evidence[0].value, '$39');
  for (const [price, label] of [['€45', 'Book a class'], ['99 USD', 'Request a quote'], ['Free trial', 'Start free trial']]) {
    const event = `<table><tr><td>2025-09-01</td><td>${price}</td><td><a href="/class">${label}</a></td></tr></table>`;
    const check = finding(history + reference + event, 'purchase');
    assert.equal(check.status, 'pass');
    assert.equal(check.evidence[0].value, price);
  }
  assert.equal(finding('<nav><a href="/signup">Start free trial</a></nav>', 'purchase').status, 'pass');
});

test('the frozen forty checks total 60 reading, 15 answers and 25 actions', () => {
  assert.equal(RULES.length, 40); assert.equal(new Set(RULES.map((rule) => rule.id)).size, 40);
  const sum = (groups) => RULES.filter((rule) => groups.includes(rule.group)).reduce((total, rule) => total + rule.weight, 0);
  assert.equal(sum(['access', 'understanding', 'speed-mobile']), 60); assert.equal(sum(['answers']), 15); assert.equal(sum(['actions']), 25);
});
test('DOM parsing excludes scripts and hidden copy, recognizes nested schema and associated labels', () => {
  const doc = analyzeDocument(html.replace('</body>', '<p hidden>SECRET_HIDDEN</p><script>SECRET_SCRIPT</script></body>'), url);
  assert.equal(doc.visible.includes('SECRET'), false); assert.equal(doc.missingLabels.length, 0);
  assert.equal(doc.entities[0].name, 'Useful'); assert.equal(doc.priceText, '99 USD');
  assert.equal(publicLink(null, url), null); assert.equal(publicLink('javascript:alert(1)', url), null);
  assert.equal(publicLink('https://user:secret@example.com/', url), null);
});
test('a clean modern static site does not receive a perfect score or an invented agent capability', () => {
  const report = evaluateReport(observation());
  assert.ok(report.score <= 75); assert.equal(report.scoring.verifiedAction, false);
  assert.equal(report.checks.find((finding) => finding.id === 'crux').status, 'unknown');
  assert.equal(report.checks.find((finding) => finding.id === 'rendered').status, 'unknown');
  assert.equal(report.checks.find((finding) => finding.id === 'mcp').status, 'unknown');
  for (const finding of report.checks.filter((finding) => finding.status !== 'unknown')) assert.ok(finding.evidence.length);
});
test('absent optional protocols are upgrades; a malformed declared JSON block is an evidenced problem', () => {
  const seen = observation(html.replace('"@type":"Organization"', 'BROKEN'));
  seen.probes.mcp = response('not found', { status: 404, ok: false, valid: false });
  const report = evaluateReport(seen);
  assert.equal(report.checks.find((finding) => finding.id === 'jsonld').status, 'problem');
  assert.equal(report.checks.find((finding) => finding.id === 'mcp').status, 'upgrade');
});
test('training opt-outs do not become a search access failure, longest Allow wins', async () => {
  const robots = 'User-agent: GPTBot\nDisallow: /\nUser-agent: OAI-SearchBot\nDisallow: /\nAllow: /public/\nUser-agent: Google-Extended\nDisallow: /\n';
  const report = await runFreeCheck('https://business.example/public/', { fetcher: async (target, options) => target.endsWith('/robots.txt') ? response(robots, { finalUrl: target, contentType: 'text/plain' }) : options.userAgent || target.endsWith('/public/') ? response(html, { finalUrl: target }) : response('', { status: 404, ok: false, finalUrl: target }), cruxKey: null });
  assert.equal(report.policies.find((policy) => policy.agent === 'GPTBot').allowed, false);
  assert.equal(report.policies.find((policy) => policy.agent === 'OAI-SearchBot').allowed, true);
  assert.equal(report.checks.find((finding) => finding.id === 'robots').status, 'pass');
  assert.equal(report.requests.filter((request) => request.userAgent.endsWith('/1.0')).length >= AGENTS.length, true);
});
test('a real refusal is kept separate from a missing network measurement', async () => {
  await assert.rejects(runFreeCheck(url, { fetcher: async () => response('Access denied', { status: 403, ok: false }), cruxKey: null }),
    { status: 422, code: 'not_assessed', assessment: 'not_assessed', sourceStatus: 403 });
  await assert.rejects(runFreeCheck(url, { fetcher: async () => { throw Error('network unavailable'); }, cruxKey: null }),
    { status: 502, code: 'not_assessed', assessment: 'unreachable', sourceStatus: null });
});
test('credential, private host and non-web inputs are refused without a fetch', () => {
  for (const input of ['http://127.0.0.1/', 'http://localhost/', 'http://169.254.169.254/', 'https://user:secret@site.com/', 'ftp://site.com/', 'https://site.com:8080/']) assert.throws(() => normalizeInput(input));
  assert.equal(normalizeInput('https://business.example/?token=secret#private').href, url);
});
const base = { x402Version: 2, resource: { url: 'https://business.example/data', description: 'Public data', mimeType: 'application/json' }, accepts: [{ scheme: 'exact', network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', amount: '10000', asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', payTo: 'J7aN3PLJnTCF5qpEnvJHJsnCjcGuqC2rYtEM8Gv3xwg', maxTimeoutSeconds: 300 }] };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
test('maintained Solana profile accepts the received valid payee and rejects arbitrary printable strings', async () => {
  assert.equal(parseX402Challenge(encode(base)).error, undefined);
  const seen = await collectObservation(url, { fetcher: async () => response('', { status: 402, ok: false, headers: { 'payment-required': encode(base) } }), cruxKey: null });
  assert.equal(seen.probes.payment.valid, true);
  assert.equal(seen.document, null);
  for (const payTo of ['notAnAddress', 'A'.repeat(32), 'z'.repeat(44), '0'.repeat(32), '0x1111111111111111111111111111111111111111']) {
    const invalid = structuredClone(base); invalid.accepts[0].payTo = payTo;
    assert.ok(parseX402Challenge(encode(invalid)).error);
  }
});
test('network binding preserves the EVM boundary and refuses a Solana key on EVM', () => {
  const evm = structuredClone(base); Object.assign(evm.accepts[0], { network: 'eip155:8453', asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', payTo: '0x1111111111111111111111111111111111111111' });
  assert.equal(parseX402Challenge(encode(evm)).error, undefined);
  evm.accepts[0].payTo = base.accepts[0].payTo; assert.ok(parseX402Challenge(encode(evm)).error);
});
test('an observed noindex stays a search finding when robots.txt is unavailable', () => {
  const seen = observation(); seen.page.headers['x-robots-tag'] = 'noindex';
  seen.policies = [{ agent: 'Googlebot', purpose: 'search', allowed: null }];
  const finding = evaluateReport(seen).checks.find((item) => item.id === 'robots');
  assert.equal(finding.status, 'problem'); assert.match(finding.detail, /noindex/);
});
test('a readable contract must contain actionable structure, not a bare marketing name', async () => {
  const { protocolValidity } = await import('../../lib/free-check-v2/probe.js');
  assert.equal(protocolValidity('openapi', response('{"openapi":"3.1.0","paths":{}}')), false);
  assert.equal(protocolValidity('a2a', response('{"name":"Marketing"}')), false);
  assert.equal(protocolValidity('openapi', response('{"openapi":"3.1.0","paths":{"/read":{"get":{"responses":{"200":{}}}}}}')), true);
});
test('training and user-request refusals leave the search user-agent result intact', () => {
  const seen = observation();
  seen.bots = [
    { agent: 'GPTBot', purpose: 'training', status: 403 },
    { agent: 'ChatGPT-User', purpose: 'user-request', status: 403 },
    { agent: 'OAI-SearchBot', purpose: 'search', status: 200 },
  ];
  assert.equal(evaluateReport(seen).checks.find((item) => item.id === 'bot-fetches').status, 'pass');
});

test('an MCP endpoint named in the site guide is not reported as missing', () => {
  const seen = observation();
  seen.probes.mcp = response('not found', { status: 404, ok: false, valid: false, declared: 'https://business.example/mcp' });
  const mcp = evaluateReport(seen).checks.find((finding) => finding.id === 'mcp');
  assert.equal(mcp.status, 'unknown'); assert.match(mcp.detail, /business\.example\/mcp/); assert.equal(mcp.offer, null);
});
test('controls hidden from assistive technology need no label; title and placeholder name a control', () => {
  const doc = analyzeDocument('<body><input aria-hidden="true" tabindex="-1"><div hidden><select></select></div><input type="checkbox" class="hidden" aria-hidden="true"><input type="email" placeholder="Email"><input title="Search"><input name="bare"></body>', url);
  assert.equal(doc.controls, 3); assert.deepEqual(doc.missingLabels, [{ tag: 'input', name: 'bare' }]);
});
test('initial-scale=1 counts as a mobile viewport; a refused crawler-name request stays unverified', () => {
  const seen = observation(html.replace('width=device-width, initial-scale=1', 'initial-scale=1,user-scalable=yes'));
  seen.bots = [{ agent: 'Googlebot', purpose: 'search', status: 403, challenge: true }, { agent: 'OAI-SearchBot', purpose: 'search', status: 200 }];
  const report = evaluateReport(seen);
  assert.equal(report.checks.find((finding) => finding.id === 'viewport').status, 'pass');
  assert.equal(report.checks.find((finding) => finding.id === 'bot-fetches').status, 'unknown');
});
test('robots.txt follows a redirect to another host and an oversized file is still read', async () => {
  const moved = Object.assign(Error('Redirect left the site origin'), { code: 'off_origin_redirect', location: 'https://en.business.example/robots.txt' });
  const big = `User-agent: OAI-SearchBot\nDisallow: /\n# ${'x'.repeat(600_000)}`;
  const fetcher = (robots) => async (target, options) => target === 'https://business.example/robots.txt' ? (() => { throw moved; })()
    : target.endsWith('/robots.txt') ? response(robots, { finalUrl: target, contentType: 'text/plain', oversize: robots.length > options.maxBytes, body: robots.slice(0, options.maxBytes) })
    : response(html, { finalUrl: target });
  const report = await runFreeCheck(url, { fetcher: fetcher(big), cruxKey: null });
  assert.equal(report.policies.find((policy) => policy.agent === 'OAI-SearchBot').allowed, false);
  assert.equal(report.checks.find((finding) => finding.id === 'robots').status, 'problem');
  assert.ok(report.requests.some((request) => request.url === 'https://business.example/robots.txt'));
});
test('a report leads with Problems in site wording, three fixes with points and one offer', () => {
  const report = evaluateReport(observation(html.replace('Buy this service for 99 USD. ', '')));
  const purchase = report.checks.find((finding) => finding.id === 'purchase');
  assert.equal(purchase.status, 'problem'); assert.match(purchase.detail, /Useful/); assert.match(purchase.detail, /no price/);
  assert.equal(report.checks.find((finding) => finding.id === 'mcp').status, 'unknown');
  assert.equal(report.summary.topFixes.length, 3); assert.equal(report.summary.topFixes[0].id, 'purchase');
  assert.equal(report.summary.offer, 'agent_front_door');
  for (const finding of report.checks) assert.doesNotMatch(`${finding.detail} ${finding.fix || ''}`, /if suitable|only if|where appropriate|where useful|\b1 points\b|[–—]/);
});
test('the CrUX key is sent in a header, never in the URL', async () => {
  const seen = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (target, init) => { seen.push({ target: String(target), key: init.headers['x-goog-api-key'] }); return { ok: true, json: async () => ({ record: { collectionPeriod: {}, metrics: { largest_contentful_paint: { percentiles: { p75: 2100 } }, cumulative_layout_shift: { percentiles: { p75: '0.02' } }, interaction_to_next_paint: { percentiles: { p75: 150 } } } } }) }; };
  try {
    const report = await runFreeCheck(url, { fetcher: async (target) => response(html, { finalUrl: target }), cruxKey: 'test-key-value' });
    assert.equal(report.checks.find((finding) => finding.id === 'crux').status, 'pass');
    assert.equal(seen.length, 1); assert.equal(seen[0].target.includes('test-key-value'), false); assert.equal(seen[0].key, 'test-key-value');
  } finally { globalThis.fetch = original; }
});


test('missing structured data is named separately from malformed JSON-LD syntax', () => {
  const missing = observation(html.replace(/<script type="application\/ld\+json">.*?<\/script>/, ''));
  const absent = evaluateReport(missing).checks.find((item) => item.id === 'jsonld');
  assert.equal(absent.status, 'problem'); assert.equal(absent.label, 'Structured data');
  assert.match(absent.detail, /no structured data/); assert.match(absent.fix, /Add a JSON-LD block/);
  const malformed = evaluateReport(observation(html.replace('"@type":"Organization"', 'BROKEN'))).checks.find((item) => item.id === 'jsonld');
  assert.equal(malformed.status, 'problem'); assert.equal(malformed.label, 'JSON-LD syntax');
  assert.match(malformed.detail, /not parse/); assert.match(malformed.fix, /Fix the JSON syntax/);
  assert.equal(evaluateReport(observation()).checks.find((item) => item.id === 'jsonld').status, 'pass');
});

test('the suggested starting-price example stays neutral when the site declares no price', () => {
  const report = evaluateReport(observation(html.replace('Buy this service for 99 USD. ', '')));
  const purchase = report.checks.find((item) => item.id === 'purchase');
  assert.equal(purchase.status, 'problem');
  assert.match(purchase.fix, /from X USD a month/); assert.doesNotMatch(purchase.fix, /20 USD/);
  assert.match(report.summary.topFixes.find((item) => item.id === 'purchase').fix, /from X USD a month/);
});

test('the render worker counts rendered words; a challenge, an error or a timeout stays Not verified', async () => {
  const { createRemoteRenderer } = await import('../../lib/free-check-v2/render-client.js');
  assert.equal(createRemoteRenderer({ url: '', token: '' }), null);
  assert.throws(() => createRemoteRenderer({ url: 'http://worker.example', token: 't' }), /HTTPS/);
  const seen = [];
  const worker = (body, status = 200, delay = 0) => async (target, init) => {
    seen.push({ target: String(target), auth: init.headers.authorization, sent: JSON.parse(init.body) });
    await new Promise((resolve, reject) => { const timer = setTimeout(resolve, delay); init.signal.addEventListener('abort', () => { clearTimeout(timer); reject(init.signal.reason); }); });
    return { ok: status < 400, status, json: async () => body };
  };
  const ok = createRemoteRenderer({ url: 'https://worker.example', token: 'tok', fetchImpl: worker({ words: 900, extraWords: 850, challenged: false }) });
  const run = (renderer) => runFreeCheck(url, { fetcher: async (target) => response(html, { finalUrl: target }), cruxKey: null, renderer });
  assert.equal((await run(ok)).checks.find((finding) => finding.id === 'rendered').status, 'pass');
  assert.equal(seen[0].target, 'https://worker.example/render'); assert.equal(seen[0].auth, 'Bearer tok'); assert.equal(seen[0].sent.url, url);
  for (const renderer of [
    createRemoteRenderer({ url: 'https://worker.example', token: 'tok', fetchImpl: worker({ words: 20, extraWords: 0, challenged: true }) }),
    createRemoteRenderer({ url: 'https://worker.example', token: 'tok', fetchImpl: worker({ error: 'x' }, 422) }),
    createRemoteRenderer({ url: 'https://worker.example', token: 'tok', timeoutMs: 50, fetchImpl: worker({ words: 1, extraWords: 1 }, 200, 500) }),
  ]) assert.equal((await run(renderer)).checks.find((finding) => finding.id === 'rendered').status, 'unknown');
});

test('an unset or incomplete renderer config makes no renderer call and leaves rendered text unverified', async () => {
  const {createRemoteRenderer} = await import('../../lib/free-check-v2/render-client.js');
  for (const config of [{url: '', token: ''}, {url: 'https://worker.example', token: ''}, {url: '', token: 'fixture-only'}]) assert.equal(createRemoteRenderer(config), null);
  assert.equal(Boolean(process.env.FREE_CHECK_RENDER_URL), false);
  assert.equal(Boolean(process.env.FREE_CHECK_RENDER_TOKEN), false);
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async (target) => { calls.push(String(target)); throw Error('No external renderer is enrolled'); };
  try {
    const report = await runFreeCheck(url, {fetcher: async (target) => response(html, {finalUrl: target}), cruxKey: null});
    assert.equal(report.checks.find((finding) => finding.id === 'rendered').status, 'unknown');
    assert.deepEqual(calls, []);
  } finally { globalThis.fetch = original; }
});
