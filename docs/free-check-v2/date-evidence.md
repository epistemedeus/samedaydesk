# Can an agent find the date behind a claim?

A reader found a dated miss and its outcome on [a public forecast record](https://theaiacademy.vip/gungnir/). SameDayDesk’s **Dated facts** check missed the page’s visible update date. After the page acquired structured dates and a canonical link, the check passed.

## What changed the verdict?

We held the page text fixed and removed each addition separately from the December 27, 2026 page. These are controlled replays of [the original checker](https://github.com/epistemedeus/samedaydesk/blob/063d2451404582be0fff566bd3251568e72d5536/server/lib/free-check-v2/facts.js#L71).

| Page shows a labelled update | Structured dates | Canonical link | Original date check |
| --- | --- | --- | --- |
| Yes | Absent | Absent | Missed |
| Yes | Absent | Present | Missed |
| Yes | Present | Absent | Found |
| Yes | Present | Present | Found |

The structured fields explained the change. The canonical link affected a separate check. A date attached to a historical row tells a reader when that event happened. A label such as `Page last updated` tells them when the page changed. Either may be the right answer, depending on the question.

## Try it offline

Run this from the project root after installing the locked dependencies. It uses invented data. The assertions compare a visible update, a machine-readable update and a historical row by itself. All three examples contain the same row.

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { analyzeDocument } from './server/lib/free-check-v2/facts.js';
import { evaluateReport } from './server/lib/free-check-v2/rules.js';

const url = 'https://example.org/accuracy';
function verdict(label, meta = '') {
  const body = `<!doctype html><html lang="en"><head>${meta}</head>
    <body><h1>Estimate accuracy</h1>${label}
    <table><tr><td>2026-02-01</td><td>Missed by two days</td></tr></table>
    </body></html>`;
  const page = { body, finalUrl: url, ok: true, status: 200, headers: {}, redirects: [] };
  const report = evaluateReport({ url, page, document: analyzeDocument(body, url) });
  return report.checks.find(check => check.id === 'freshness');
}

const update = '<p>Page last updated: <strong>2026-02-03</strong></p>';
const data = '<script type="application/ld+json">' +
  '{"@type":"Article","dateModified":"2026-02-03"}</script>';
assert.equal(verdict(update).status, 'pass');
assert.equal(verdict('', data).status, 'pass');
assert.notEqual(verdict('').status, 'pass');
console.log(verdict(update).evidence);
JS
```

## Test your own question

Give a fresh reader a public page and one question before showing the score. Ask for the answer and the sentence that proves it. Compare those with the evidence under **Dated facts** in the [free check](https://samedaydesk.com/tools/ai-readiness). If you need the last verification date for a claim, ask for that date specifically. Editing a page and checking its sources are separate actions.
