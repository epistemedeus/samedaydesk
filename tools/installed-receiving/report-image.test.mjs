import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { crc32 } from "node:zlib";
import { qualifyReportImage, sha256, verifyInstalledImage, verifyPublicReportImage } from "./report-image.mjs";

const source = readFileSync(new URL("../../client/public/og/first-use-report.png", import.meta.url));
const image = readFileSync(new URL("../../client/dist/og/first-use-report.png", import.meta.url));
const qualification = { source: "a".repeat(40), tree: "b".repeat(40), reportOgSha256: sha256(source) };
const contract = qualifyReportImage(qualification, source, image);
const operation = "01a2361b-a89c-734d-b06f-e5481d3f93fa";
const bytes = { bytes: source.length, sha256: sha256(source) };
const installed = { source: qualification.source, tree: qualification.tree, operation, state: "completed",
  activeOperationBefore: operation, activeOperationAfter: operation, files: { public: bytes, dist: bytes },
  assignedOrigin: { status: 200, tlsVerified: true, ...bytes }, delivery: { smartImageEnabled: true } };
const receive = body => verifyPublicReportImage(contract, installed, body, { type: "image/png" });

function encode(filter = "null") {
  const result = spawnSync("ffmpeg", ["-nostdin", "-v", "error", "-f", "image2pipe", "-c:v", "png",
    "-i", "pipe:0", "-vf", `${filter},setsar=1`, "-frames:v", "1", "-threads", "1", "-c:v", "png", "-f", "image2pipe", "pipe:1"],
  { input: source, timeout: 8_000, maxBuffer: 2 ** 20 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr.toString());
  return result.stdout;
}

test("only the public unsigned OG can keep identical display pixels in a different encoding", () => {
  verifyInstalledImage(contract, installed);
  const reencoded = encode();
  assert.equal(receive(reencoded).public.reencoded, true);
  assert.throws(() => qualifyReportImage(qualification, source, reencoded), /Emitted report image byte hash/);
  assert.throws(() => verifyInstalledImage(contract, { ...installed, assignedOrigin: {
    status: 200, tlsVerified: true, bytes: reencoded.length, sha256: sha256(reencoded),
  }}), /Assigned-origin report image byte length|Assigned-origin report image byte identity/);
});

test("a changed pixel is refused and a restored image works", () => {
  const changed = encode("drawbox=x=0:y=0:w=1:h=1:color=red:t=fill");
  assert.throws(() => receive(changed), /Public OG decoded pixel identity/);
  assert.equal(receive(source).public.reencoded, false);
});

test("a different color interpretation is refused even with identical sample bytes", () => {
  const srgb = Buffer.from("00000001735247420000000000", "hex");
  srgb.writeUInt32BE(crc32(srgb.subarray(4, 9)), 9);
  const color = Buffer.concat([source.subarray(0, 33), srgb, source.subarray(33)]);
  assert.throws(() => receive(color), /Public OG display metadata identity/);
});
