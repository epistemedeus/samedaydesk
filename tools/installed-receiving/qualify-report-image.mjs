import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { qualifyReportImage } from "./report-image.mjs";

const [qualification, source, emitted, ...extra] = process.argv.slice(2);
assert.ok(qualification && source && emitted && !extra.length,
  "Usage: node qualify-report-image.mjs QUALIFICATION.json client/public/og/first-use-report.png client/dist/og/first-use-report.png");
const [manifest, sourceBytes, emittedBytes] = await Promise.all([readFile(qualification), readFile(source), readFile(emitted)]);
console.log(JSON.stringify(qualifyReportImage(JSON.parse(manifest), sourceBytes, emittedBytes), null, 2));
