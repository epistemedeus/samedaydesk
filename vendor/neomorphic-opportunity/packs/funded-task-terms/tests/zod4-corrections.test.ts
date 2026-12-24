import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { ERROR_CODES, parseTerms } from "../src/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function golden(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(root, "fixtures/golden/complete.terms.json"), "utf8")) as Record<
    string,
    unknown
  >;
}

function cloneGolden(): Record<string, unknown> {
  return structuredClone(golden());
}

test("missing maxCorrections keeps the original required message and path", () => {
  const doc = cloneGolden();
  const policy = doc.correctionPolicy as Record<string, unknown>;
  delete policy.maxCorrections;
  const parsed = parseTerms(doc);
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.equal(parsed.code, ERROR_CODES.UNBOUNDED_CORRECTIONS);
  assert.equal(parsed.message, "correctionPolicy.maxCorrections is required (bounded; not unlimited)");
  assert.deepEqual(parsed.path, ["correctionPolicy", "maxCorrections"]);
});

test("non-numeric maxCorrections keeps the original invalid-type message and path", () => {
  const doc = cloneGolden();
  (doc.correctionPolicy as Record<string, unknown>).maxCorrections = "2";
  const parsed = parseTerms(doc);
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.equal(parsed.code, ERROR_CODES.UNBOUNDED_CORRECTIONS);
  assert.equal(parsed.message, "correctionPolicy.maxCorrections must be an integer >= 0");
  assert.deepEqual(parsed.path, ["correctionPolicy", "maxCorrections"]);
});

test("null maxCorrections keeps the original invalid-type message and path", () => {
  const doc = cloneGolden();
  (doc.correctionPolicy as Record<string, unknown>).maxCorrections = null;
  const parsed = parseTerms(doc);
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.equal(parsed.message, "correctionPolicy.maxCorrections must be an integer >= 0");
  assert.deepEqual(parsed.path, ["correctionPolicy", "maxCorrections"]);
});

test("negative maxCorrections keeps the bounded minimum message and path", () => {
  const parsed = parseTerms(
    JSON.parse(readFileSync(join(root, "fixtures/negatives/max-corrections-negative.json"), "utf8")),
  );
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.equal(parsed.code, ERROR_CODES.UNBOUNDED_CORRECTIONS);
  assert.equal(
    parsed.message,
    "correctionPolicy.maxCorrections must be >= 0 (negative means unlimited, forbidden)",
  );
  assert.deepEqual(parsed.path, ["correctionPolicy", "maxCorrections"]);
});

test("golden fixture recovers after an invalid correctionPolicy", () => {
  const broken = cloneGolden();
  delete (broken.correctionPolicy as Record<string, unknown>).maxCorrections;
  const rejected = parseTerms(broken);
  assert.equal(rejected.ok, false);
  const recovered = parseTerms(golden());
  assert.equal(recovered.ok, true);
  if (!recovered.ok) return;
  assert.equal(recovered.value.correctionPolicy.maxCorrections, 1);
});
