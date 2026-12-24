import assert from "node:assert/strict";
import test from "node:test";
import {
  noticeBodySchema,
  parseBody,
  submitBodySchema,
} from "../src/opportunity/validate.js";

const artifact = {
  ref: "fixture:s275-test-not-fetched",
  digestSha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  mediaType: "text/plain",
  bytes: 12,
};

test("submit evidence accepts a string-keyed object record", () => {
  const parsed = parseBody(submitBodySchema, {
    provenance: "fixture",
    artifact,
    evidence: { kind: "discovery_trace", note: "fixture" },
  });
  assert.equal(parsed.evidence.kind, "discovery_trace");
  assert.equal(parsed.evidence.note, "fixture");
});

test("submit evidence rejects a non-object record", () => {
  assert.throws(
    () =>
      parseBody(submitBodySchema, {
        provenance: "fixture",
        artifact,
        evidence: ["not-a-record"],
      }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "invalid_input");
      return true;
    },
  );
});

test("notice preservedPromise accepts a string-keyed object record", () => {
  const parsed = parseBody(noticeBodySchema, {
    campaignKey: "camp-01",
    preservedPromise: { reward: "0.10", asset: "USDC" },
  });
  assert.equal(parsed.preservedPromise.reward, "0.10");
});

test("notice preservedPromise rejects a non-object record", () => {
  assert.throws(
    () =>
      parseBody(noticeBodySchema, {
        campaignKey: "camp-01",
        preservedPromise: ["not-a-record"],
      }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "invalid_input");
      return true;
    },
  );
});

test("submit evidence recovers after a rejected non-object record", () => {
  assert.throws(() =>
    parseBody(submitBodySchema, {
      provenance: "fixture",
      artifact,
      evidence: null,
    }),
  );
  const parsed = parseBody(submitBodySchema, {
    provenance: "fixture",
    artifact,
    evidence: { kind: "discovery_trace" },
  });
  assert.equal(parsed.evidence.kind, "discovery_trace");
});
