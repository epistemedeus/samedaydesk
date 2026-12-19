import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import express from "express";
import { mountProductionClient } from "../../server/lib/spa-client.js";
import { evaluate, launchChrome, navigate, setViewport } from "./chrome.mjs";

const dist = fileURLToPath(new URL("../../client/dist/", import.meta.url));

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844, mobile: true }]) {
  test(`the mounted quote shows its status and price below navigation at ${viewport.width}px`, async t => {
    let quotes = 0;
    const app = express();
    app.get("/api/x402-quote", (_req, res) => {
      quotes++;
      res.json({
        status: 402, requestedAt: "2026-12-19T12:00:00Z",
        paymentRequired: { accepts: [{
          scheme: "exact", amount: "50000", network: "eip155:8453",
          payTo: "fixture-recipient", asset: "fixture", maxTimeoutSeconds: 60,
        }] },
      });
    });
    app.post("/api/pulse/journey", (_req, res) => res.sendStatus(204));
    mountProductionClient(app, dist);
    const server = app.listen(0, "127.0.0.1");
    t.after(() => { server.closeAllConnections(); server.close(); });
    await once(server, "listening");
    const origin = `http://127.0.0.1:${server.address().port}`;
    const chrome = await launchChrome({ viewport });
    t.after(() => chrome.close());
    const { cdp } = chrome;
    cdp.on("Fetch.requestPaused", ({ requestId, request }) => {
      if (new URL(request.url).origin === origin) return cdp.send("Fetch.continueRequest", { requestId });
      return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
    });
    await cdp.send("Fetch.enable");
    await setViewport(cdp, viewport);
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await navigate(cdp, origin + "/x402");
    const run = expression => evaluate(cdp, expression);
    async function waitFor(expression) {
      for (let i = 0; i < 100; i++) {
        if (await run(`Boolean(${expression})`)) return;
        await delay(50);
      }
      assert.fail(expression);
    }
    await waitFor('performance.getEntriesByName("sdd:react-ready").length');
    await run("document.fonts.ready.then(() => true)");
    assert.match(await run('document.querySelector("main header").innerText'), /Either call costs 0\.05 USDC on Base\./);
    await run(`document.querySelector('main header a[href="#quote-title"]').click()`);
    await waitFor('location.hash === "#quote-title"');
    await delay(350);
    assert.equal(quotes, 0);
    const panel = 'document.querySelector(\'[aria-labelledby="quote-title"]\')';
    await run(`${panel}.querySelector("button").click()`);
    await waitFor(`${panel}.querySelector("[aria-live] dd")`);
    assert.equal(quotes, 1);
    // A matching string can still be hidden behind the fixed header after the jump.
    for (const [selector, expected] of [["p b", "HTTP 402"], ["dd", "0.05 USDC (50000 units)"]]) {
      const result = await run(`(() => {
        const el = ${panel}.querySelector("[aria-live] ${selector}");
        const box = el.getBoundingClientRect();
        const nav = document.querySelector("header").getBoundingClientRect();
        const center = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return { text: el.textContent, visible: box.top >= nav.bottom && box.bottom <= innerHeight && el.contains(center) };
      })()`);
      assert.deepEqual(result, { text: expected, visible: true });
    }
  });
}
