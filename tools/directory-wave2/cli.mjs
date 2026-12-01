#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { readBoundedJson, readChecksSnapshot, renderCheckBadge, renderChecksMarkdown, writeChecksSnapshot } from "./index.mjs";

async function main([operation, input, output, ...rest]) {
  if (!input || !output || rest.length || !["probe", "render"].includes(operation)) {
    throw new Error("Usage: directory-checks probe targets.json checks.json | render checks.json output-directory");
  }
  if (operation === "probe") {
    const { probeDirectory } = await import("./probe.mjs");
    const targets = await readBoundedJson(input, 16 * 1024);
    if (!Array.isArray(targets)) throw new Error("Expected a public target list");
    const snapshot = await probeDirectory(targets);
    await writeChecksSnapshot(output, snapshot);
    return;
  }
  const snapshot = await readChecksSnapshot(input, { allowFixtures: true });
  await mkdir(output);
  await writeFile(join(output, "checks.md"), renderChecksMarkdown(snapshot), { flag: "wx", mode: 0o640 });
  for (const kind of ["mcp", "x402"]) {
    for (const card of snapshot[kind]) {
      const file = join(output, kind, `${card.subjectKey}.svg`);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, renderCheckBadge(card), { flag: "wx", mode: 0o640 });
    }
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.code ? `Directory checks command failed (${error.code})` : "Directory checks command failed. Check the inputs and command.");
  process.exitCode = 1;
}
