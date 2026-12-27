import { parse } from 'parse5';

const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const ignored = new Set(['script', 'style', 'template', 'noscript', 'svg']);
const attr = (node, name) => node?.attrs?.find((a) => a.name === name)?.value ?? null;
export const excerpt = (value, size = 220) => normalize(value).slice(0, size);
export function publicLink(value, base) {
  try {
    if (typeof value !== 'string' || !value.trim()) return null;
    const url = new URL(value, base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    url.hash = '';
    // Never retain query tokens or submit forms while discovering a public route.
    url.search = '';
    return url.href;
  } catch { return null; }
}
const hidden = (node) => ignored.has(node.tagName) || attr(node, 'hidden') !== null || attr(node, 'aria-hidden') === 'true';
function text(node, all = false) {
  if (!all && hidden(node)) return '';
  if (node.nodeName === '#text') return node.value;
  return (node.childNodes || []).map((child) => text(child, all)).join(' ');
}
export function isPurchaseAction(label) {
  return /\b(?:buy|book|order|checkout|start|contact|try|shop|sign up|get started)\b/i.test(label) ||
    /\b(?:get|request|ask for)(?: (?:an?|my|your))?(?: (?:free|custom|instant|price))? quote\b(?! history)/i.test(label);
}
function hasPurchaseLink(node) {
  if (hidden(node)) return false;
  if (node.tagName === 'a' && attr(node, 'href')) return isPurchaseAction(excerpt(text(node), 100));
  return (node.childNodes || []).some(hasPurchaseLink);
}
function pageFacts(body, schemas, links) {
  const dates = new Map();
  function addDate(value) {
    if (typeof value !== 'string') return;
    const day = /^(\d{4}-\d{2}-\d{2})(?:$|[T ]\d\d:)/i.exec(value)?.[1];
    // Date.parse rolls some impossible dates forward. Compare the written day before any timezone shift.
    if (!day || day.startsWith('0000') || dates.has(day) || !Number.isFinite(Date.parse(value))) return;
    if (new Date(day).toISOString().startsWith(day)) dates.set(day, value);
  }
  for (const item of schemas) { addDate(item.dateModified); addDate(item.datePublished); }

  let priceText = '', marketPrice = '';
  const quoteHistory = links.some(({ label }) => /\bquote history\b/i.test(label));
  function readPrice(copy, table = null) {
    if (priceText) return;
    // Keep looking beyond market data for a separate offer on the same page.
    const datedQuotes = table && /\b\d{4}-\d{2}-\d{2}\b/.test(copy) &&
      (/\bclose\b/i.test(copy) || (quoteHistory && !hasPurchaseLink(table)));
    const quotes = table && (datedQuotes || /\b(?:ticker|quote history|closing price|stock price)\b/i.test(copy) ||
      (/\bentry\b/i.test(copy) && /\bexit\b/i.test(copy)));
    for (const match of copy.matchAll(/[$€£]\s*\d(?:[.,]?\d)*(?:\s*(?:\/|per)\s*\w+)?|\b\d[\d,.]*\s*(?:USD|EUR|GBP)\b|\bfree\s+(?:plan|trial|tier)\b/gi)) {
      if (quotes) { marketPrice ||= excerpt(match[0]); return; }
      const before = copy.slice(Math.max(0, match.index - 40), match.index);
      if (/\b(?:(?:stock|share|closing) price|stock quote|closed at)(?: (?:of|was|at))?:? *$/i.test(before)) {
        marketPrice ||= excerpt(match[0]);
      } else {
        priceText = excerpt(match[0]);
        break;
      }
    }
  }
  // Keep inline labels with their values, without joining a heading to an unrelated row.
  const parts = [];
  function flush() {
    if (!parts.length) return;
    const copy = normalize(parts.join(' '));
    parts.length = 0;
    // A label can start a block, sentence or metadata field. A comma in a citation
    // ("the survey, updated ...") keeps the date attached to its source.
    const label = /(?:^|[·•|] *|[.!?] +)(?:(?:this )?(?:page|article) (?:was )?)?(?:last )?(?:updated|modified|published|publication date|date of publication)\b(?: on)? *[:-]? *(\d{4} *- *\d{2} *- *\d{2})\b/gi;
    for (const match of copy.matchAll(label)) {
      addDate(match[1].replaceAll(' ', ''));
    }
    readPrice(copy);
  }
  function visit(node) {
    if (node.nodeName === '#text') { parts.push(node.value); return; }
    if (hidden(node) || attr(node, 'inert') !== null ||
        /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attr(node, 'style'))) return;
    const table = node.tagName === 'table';
    if (table || node.tagName === 'nav' || attr(node, 'role') === 'navigation') {
      flush();
      readPrice(normalize(text(node)), table ? node : null);
      return;
    }
    if (node.tagName === 'time') addDate(attr(node, 'datetime'));
    const block = /^(?:p|div|section|article|header|footer|main|aside|h[1-6]|li|br)$/.test(node.tagName);
    if (block) flush();
    for (const child of node.childNodes || []) visit(child);
    if (block) flush();
  }
  visit(body);
  flush();
  return { dates: [...dates.values()], priceText, marketPrice };
}
function opening(visible, headings, tag) {
  const h1 = headings.find((heading) => heading.level === 1)?.value;
  const at = h1 ? visible.indexOf(h1) : -1;
  if (at >= 0) return visible.slice(at, at + 850);
  const main = tag('main')[0];
  return normalize(main ? text(main) : visible).slice(0, 850);
}
export function analyzeDocument(body, url) {
  const root = parse(String(body || ''));
  const nodes = [];
  function walk(node) { if (node.tagName) nodes.push(node); for (const child of node.childNodes || []) walk(child); }
  walk(root);
  const tag = (name) => nodes.filter((node) => node.tagName === name);
  const meta = (name) => attr(tag('meta').find((node) => attr(node, 'name')?.toLowerCase() === name || attr(node, 'property')?.toLowerCase() === name), 'content');
  const links = tag('a').map((node) => ({ url: publicLink(attr(node, 'href'), url), label: excerpt(text(node), 100) })).filter((item) => item.url);
  const linkRel = (name) => tag('link').filter((node) => (attr(node, 'rel') || '').split(/\s+/).includes(name));
  const schemas = [], invalidSchemas = [];
  for (const node of tag('script').filter((node) => attr(node, 'type')?.toLowerCase() === 'application/ld+json')) {
    const raw = text(node, true);
    try {
      const data = JSON.parse(raw);
      const collect = (item, depth = 0) => {
        if (depth > 16 || !item || typeof item !== 'object') return;
        if (Array.isArray(item)) return item.forEach((value) => collect(value, depth + 1));
        if (item['@type']) schemas.push(item);
        for (const value of Object.values(item)) if (typeof value === 'object') collect(value, depth + 1);
      };
      collect(data);
    } catch { invalidSchemas.push(excerpt(raw, 120)); }
  }
  const types = (node) => [].concat(node?.['@type'] || []).map(String);
  const ofType = (names) => schemas.filter((node) => types(node).some((type) => names.includes(type.replace(/^https?:\/\/schema.org\//, ''))));
  const entities = ofType(['Organization', 'Corporation', 'LocalBusiness', 'Store', 'Restaurant', 'ProfessionalService']);
  const products = ofType(['Product', 'Service', 'SoftwareApplication']);
  const offers = ofType(['Offer', 'AggregateOffer']).filter((node) => node.price !== undefined || node.lowPrice !== undefined || node.priceSpecification?.price !== undefined);
  const headings = nodes.filter((node) => /^h[1-6]$/.test(node.tagName)).map((node) => ({ level: Number(node.tagName[1]), value: excerpt(text(node)) }));
  const content = tag('body')[0] || root;
  const visible = normalize(text(content));
  const labels = new Map(tag('label').map((node) => [attr(node, 'for'), normalize(text(node))]));
  // Hidden from assistive technology (aria-hidden, hidden, inert, here or above): framework mirror
  // inputs and CSS menu toggles. Nobody is asked to fill them, so they need no label.
  const concealed = (node) => { for (let n = node; n?.tagName; n = n.parentNode) if (attr(n, 'aria-hidden') === 'true' || attr(n, 'hidden') !== null || attr(n, 'inert') !== null) return true; return false; };
  const controls = nodes.filter((node) => ['input', 'select', 'textarea'].includes(node.tagName) && !['hidden', 'submit', 'button', 'reset', 'image'].includes(attr(node, 'type')) && attr(node, 'disabled') === null && !concealed(node));
  const missingLabels = controls.filter((node) => {
    let parent = node.parentNode;
    while (parent) { if (parent.tagName === 'label' && normalize(text(parent))) return false; parent = parent.parentNode; }
    const labelled = (attr(node, 'aria-labelledby') || '').split(/\s+/).some((id) => nodes.some((candidate) => attr(candidate, 'id') === id && normalize(text(candidate))));
    return !(labels.get(attr(node, 'id')) || attr(node, 'aria-label')?.trim() || attr(node, 'title')?.trim() || attr(node, 'placeholder')?.trim() || labelled);
  }).map((node) => ({ tag: node.tagName, name: attr(node, 'name') || attr(node, 'id') || '(unnamed)' }));
  return {
    url, title: normalize(text(tag('title')[0] || {})), description: meta('description'),
    canonical: publicLink(attr(linkRel('canonical')[0], 'href'), url),
    language: attr(tag('html')[0], 'lang'), viewport: meta('viewport'), robots: meta('robots'),
    // The opening is the copy from the main heading on, not the menu above it.
    emptyAppShell: tag('script').some(node => attr(node, 'type') !== 'application/ld+json' && (attr(node, 'src') || node.childNodes?.some(child => child.value?.trim()))) &&
      (tag('div').some(node => ['root', 'app', '__next'].includes(attr(node, 'id')) && !normalize(text(node))) || /(?:enable|requires?|turn on) javascript/i.test(visible)),
    headings, visible, opening: opening(visible, headings, tag), siteName: normalize(meta('og:site_name')) || null, words: visible.split(/\s+/).filter(Boolean).length,
    links, schemas, schemaTypes: [...new Set(schemas.flatMap(types))], invalidSchemas,
    entities, products, offers, faq: ofType(['FAQPage', 'Question']), ...pageFacts(content, schemas, links),
    images: tag('img').map((node) => ({ src: publicLink(attr(node, 'src'), url), alt: attr(node, 'alt') })),
    controls: controls.length, missingLabels,
    markdown: tag('link').filter((node) => /text\/(markdown|plain)/.test(attr(node, 'type') || '')).map((node) => publicLink(attr(node, 'href'), url)).filter(Boolean),
    hreflang: tag('link').filter((node) => attr(node, 'hreflang')).map((node) => ({ language: attr(node, 'hreflang'), url: publicLink(attr(node, 'href'), url) })),
    webmcpDeclared: /(?:navigator\s*\.\s*modelContext|toolname\s*=)/i.test(body),
  };
}
