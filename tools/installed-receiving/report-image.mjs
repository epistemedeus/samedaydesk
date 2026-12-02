import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";

export const REPORT_IMAGE_PATH = "/og/first-use-report.png";
export const MAX_PNG_BYTES = 2 * 1024 * 1024;
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const PRESENTATION = new Set(["iCCP", "sRGB", "gAMA", "cHRM", "cICP", "mDCv", "cLLi", "sBIT", "bKGD", "PLTE", "tRNS"]);
const SINGLE = new Set(["IHDR", "IEND", "pHYs", "eXIf", ...PRESENTATION]);

// Inspect PNG display metadata before the installed decoder handles the actual pixels.
function exifDisplay(chunk) {
  if (!chunk) return { orientation: 1, colorSpace: null };
  const little = chunk.toString("ascii", 0, 2) === "II";
  assert.ok(little || chunk.toString("ascii", 0, 2) === "MM", "Invalid EXIF byte order");
  const u16 = little ? Buffer.prototype.readUInt16LE : Buffer.prototype.readUInt16BE;
  const u32 = little ? Buffer.prototype.readUInt32LE : Buffer.prototype.readUInt32BE;
  const short = offset => u16.call(chunk, offset);
  const long = offset => u32.call(chunk, offset);
  assert.equal(short(2), 42, "Invalid EXIF TIFF header");
  function field(directory, wanted, type) {
    const count = short(directory);
    assert.ok(directory + 2 + count * 12 + 4 <= chunk.length, "Invalid EXIF directory");
    let value;
    for (let entry = directory + 2; entry < directory + 2 + count * 12; entry += 12) {
      if (short(entry) !== wanted) continue;
      assert.equal(value, undefined, "Duplicate EXIF display field");
      assert.equal(short(entry + 2), type, "Invalid EXIF display field type");
      assert.equal(long(entry + 4), 1, "Invalid EXIF display field count");
      value = type === 3 ? short(entry + 8) : long(entry + 8);
    }
    return value;
  }
  const primary = long(4);
  const orientation = field(primary, 0x0112, 3) ?? 1;
  assert.ok(orientation >= 1 && orientation <= 8, "Invalid EXIF orientation");
  const secondary = field(primary, 0x8769, 4);
  const colorSpace = secondary ? field(secondary, 0xa001, 3) : undefined;
  return { orientation, colorSpace: colorSpace === 0xffff ? null : colorSpace ?? null };
}

function aspectRatio(chunk) {
  if (!chunk) return { aspect: "1:1", physicalResolution: null };
  assert.equal(chunk.length, 9, "Invalid PNG physical resolution");
  const x = chunk.readUInt32BE(0), y = chunk.readUInt32BE(4), unit = chunk[8];
  assert.ok(x && y && unit <= 1, "Invalid PNG pixel aspect");
  let a = x, b = y;
  while (b) [a, b] = [b, a % b];
  return { aspect: `${x / a}:${y / a}`, physicalResolution: { x, y, unit } };
}

export function inspectReportPng(bytes, dimensions) {
  assert.ok(bytes.length <= MAX_PNG_BYTES, "PNG exceeds the report size bound");
  assert.ok(bytes.subarray(0, 8).equals(PNG), "The report response must contain a PNG");
  const chunks = [];
  const single = new Map();
  let cursor = 8;
  while (cursor < bytes.length) {
    assert.ok(bytes.length - cursor >= 12, "Truncated PNG chunk envelope");
    const length = bytes.readUInt32BE(cursor);
    const kind = bytes.toString("ascii", cursor + 4, cursor + 8);
    assert.match(kind, /^[A-Za-z]{4}$/, "Invalid PNG chunk name");
    const end = cursor + length + 12;
    assert.ok(end <= bytes.length, "Truncated PNG chunk");
    assert.equal(crc32(bytes.subarray(cursor + 4, end - 4)), bytes.readUInt32BE(end - 4), "Invalid PNG CRC");
    const payload = bytes.subarray(cursor + 8, end - 4);
    if (SINGLE.has(kind)) {
      assert.ok(!single.has(kind), "Duplicate PNG display chunk");
      single.set(kind, payload);
    }
    assert.ok(!["acTL", "fcTL", "fdAT"].includes(kind), "The report must be a single image");
    chunks.push({ kind, bytes: length, sha256: sha256(payload) });
    cursor = end;
    if (kind === "IEND") break;
  }
  assert.equal(chunks[0]?.kind, "IHDR", "Missing PNG header");
  assert.equal(chunks.at(-1)?.kind, "IEND", "Missing PNG end");
  assert.equal(single.get("IEND").length, 0, "Invalid PNG end");
  assert.equal(cursor, bytes.length, "Trailing data after PNG end");
  const header = single.get("IHDR");
  assert.equal(header.length, 13, "Invalid PNG header");
  const width = header.readUInt32BE(0), height = header.readUInt32BE(4);
  assert.deepEqual({ width, height }, dimensions, "Unexpected report image dimensions");
  assert.equal(header[8], 8, "The report PNG requires eight-bit samples");
  assert.ok([2, 6].includes(header[9]), "The report PNG requires RGB or RGBA");
  assert.ok(header[10] === 0 && header[11] === 0 && header[12] <= 1, "Unsupported PNG image encoding");
  const display = {
    bitDepth: header[8],
    colorType: header[9],
    ...exifDisplay(single.get("eXIf")),
    pixelAspect: aspectRatio(single.get("pHYs")).aspect,
    colorChunks: Object.fromEntries(chunks.filter(chunk => PRESENTATION.has(chunk.kind))
      .map(chunk => [chunk.kind, chunk.sha256]).sort(([a], [b]) => a < b ? -1 : Number(a !== b))),
  };
  const decodedBytes = width * height * 4;
  const output = spawnSync("ffmpeg", ["-nostdin", "-v", "error", "-xerror", "-threads", "1",
    "-f", "image2pipe", "-c:v", "png", "-noautorotate", "-i", "pipe:0",
    "-frames:v", "1", "-pix_fmt", "rgba", "-f", "rawvideo", "-threads", "1", "pipe:1"],
  { input: bytes, timeout: 8_000, maxBuffer: decodedBytes + 65536 });
  assert.ifError(output.error);
  assert.equal(output.status, 0, "FFmpeg could not decode the report PNG");
  assert.equal(output.stdout.length, decodedBytes, "Unexpected decoded PNG sample count");
  return { width, height, bytes: bytes.length, encodedSha256: sha256(bytes),
    rgbaSha256: sha256(output.stdout), display, physicalResolution: aspectRatio(single.get("pHYs")).physicalResolution, chunks };
}

export function qualifyReportImage(qualification, source, emitted) {
  assert.match(qualification.source, /^[0-9a-f]{40}$/);
  assert.match(qualification.tree, /^[0-9a-f]{40}$/);
  assert.equal(sha256(source), qualification.reportOgSha256, "Source report image byte hash");
  assert.equal(sha256(emitted), qualification.reportOgSha256, "Emitted report image byte hash");
  return { source: qualification.source, tree: qualification.tree, path: REPORT_IMAGE_PATH,
    contract: "unsigned-public-og-png", canonical: inspectReportPng(source, { width: 1200, height: 630 }) };
}

export function verifyInstalledImage(contract, receipt) {
  assert.equal(receipt.source, contract.source, "Installed source identity");
  assert.equal(receipt.tree, contract.tree, "Installed source tree");
  assert.equal(receipt.state, "completed", "Installed build must be completed");
  assert.match(receipt.operation, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  assert.equal(receipt.activeOperationBefore, receipt.operation, "Installed operation before file read");
  assert.equal(receipt.activeOperationAfter, receipt.operation, "Installed operation after file read");
  const { bytes, encodedSha256: hash } = contract.canonical;
  for (const file of ["public", "dist"]) {
    assert.deepEqual(receipt.files[file], { bytes, sha256: hash }, `Installed ${file} report image byte identity`);
  }
  if (receipt.assignedOrigin) {
    assert.equal(receipt.assignedOrigin.status, 200, "Assigned-origin normal GET");
    assert.equal(receipt.assignedOrigin.tlsVerified, true, "Assigned-origin TLS must be verified");
    assert.equal(receipt.assignedOrigin.bytes, bytes, "Assigned-origin report image byte length");
    assert.equal(receipt.assignedOrigin.sha256, hash, "Assigned-origin report image byte identity");
  }
}

export function verifyPublicReportImage(contract, receipt, bytes, response) {
  assert.equal(contract.contract, "unsigned-public-og-png");
  assert.equal(contract.path, REPORT_IMAGE_PATH);
  assert.equal(response.type, "image/png", "Public OG image MIME type");
  const { width, height, rgbaSha256, display, encodedSha256 } = contract.canonical;
  const publicImage = inspectReportPng(bytes, { width, height });
  assert.equal(publicImage.rgbaSha256, rgbaSha256, "Public OG decoded pixel identity");
  assert.deepEqual(publicImage.display, display, "Public OG display metadata identity");
  const reencoded = publicImage.encodedSha256 !== encodedSha256;
  if (reencoded) {
    assert.ok(receipt.delivery?.webpEnabled === true || receipt.delivery?.smartImageEnabled === true,
      "The controller must receive the configured public image delivery before accepting re-encoding");
  }
  return { canonical: contract.canonical, installedFiles: receipt.files,
    assignedOrigin: receipt.assignedOrigin ?? null, public: { ...publicImage, response, reencoded },
    deliveryConfiguration: receipt.delivery ?? null,
    encodingComponent: reencoded ? "unidentified" : null };
}
