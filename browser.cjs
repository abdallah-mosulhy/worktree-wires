const { chromium, firefox, webkit } = require("playwright");
const { pathToFileURL } = require("node:url");
const { resolve } = require("node:path");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");

async function test(engine) {
  const browser = await engine.launch(
    engine === chromium && process.env.CHROME_CHANNEL
      ? { channel: process.env.CHROME_CHANNEL }
      : {},
  );
  try {
    console.log(engine.name(), browser.version());
    const p = await browser.newPage({
      acceptDownloads: true,
      viewport: { width: 1230, height: 990 },
    });
    p.setDefaultTimeout(5500);
    const requests = [],
      errors = [];
    p.on("request", (r) => {
      if (/^https?:/.test(r.url())) requests.push(r.url());
    });
    p.on("pageerror", (e) => errors.push(e.message));
    const $ = (sel) => p.locator(sel);
    const click = (sel) => $(sel).click();
    const text = (sel) => $(sel).textContent();
    const download = async (sel) => {
      const [d] = await Promise.all([p.waitForEvent("download"), click(sel)]);
      return readFileSync(await d.path(), "utf8");
    };
    await p.goto(pathToFileURL(resolve("index.html")).href);
    assert.match(await text("#hint"), /server-main.*tax-214/);
    assert.equal(await $("#checks .bad").count(), 1);
    if (engine === chromium && process.env.SAVE_PREVIEW)
      await p.screenshot({ path: "preview.png" });
    const first = await $("#observed").inputValue();
    await click('[data-id="tax-214"]');
    assert.equal(await text("#state"), "Plan only");
    assert.match(await $("#planned").inputValue(), /WEB_ORIGIN=http:\/\/localhost:5174/);
    await click('[data-id="ui-checkout"]');
    assert.equal(await $("#observed").inputValue(), first);
    console.log("PASS stale target and isolated snippets");
    await click("#use");
    assert.equal(await text("#state"), "All values match");
    await click("#relink");
    assert.equal(await $("#changes tr").count(), 6);
    await $("#right").selectOption("main");
    assert.ok(await $("#accept").isDisabled());
    await $("#right").selectOption("checkout");
    await click("#accept");
    assert.equal(await $("#checks .bad").count(), 2);
    assert.match(await $("#planned").inputValue(), /8080\/v1/);
    console.log("PASS swap preview, invalid group guard and retained comparison");
    await $("#observed").fill("OTHER=privateTestValue");
    const exported = await download("#plan-save");
    assert.equal(JSON.parse(exported).groups.main.api, "tax-214");
    assert.ok(!exported.includes("privateTestValue"));
    const snippet = await download("#env-save");
    assert.equal(snippet, await $("#planned").inputValue());
    await click("#reset");
    await click("#edit");
    await $("#file").setInputFiles({
      name: "plan.json",
      mimeType: "application/json",
      buffer: Buffer.from(exported),
    });
    await p.waitForFunction(
      () => JSON.parse(document.getElementById("manifest").value).groups.main.api === "tax-214",
    );
    await click("#apply");
    assert.equal(await $("#observed").inputValue(), "");
    assert.match(await $("#planned").inputValue(), /8081\/v1/);
    console.log("PASS offline snippet and plan export, round trip without comparison text");
    await click("#edit");
    await $("#manifest").fill('{"x":{"x":1,"x":2}}');
    await click("#apply");
    assert.match(await text("#error"), /Duplicate/);
    await click("#cancel");
    await $("#observed").fill('BAD="<img src=x>');
    assert.ok(await $("#warning").isVisible());
    assert.equal(await $("img").count(), 0);
    await click("#clear");
    assert.ok(await $("#warning").isHidden());
    console.log("PASS invalid plans and invalid assignments leave a usable draft");
    await click("#reset");
    await click("#relink");
    for (const width of [320, 355, 390, 620, 721, 850, 996, 1400]) {
      await p.setViewportSize({ width, height: 800 });
      assert.ok(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        "overflow at " + width,
      );
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
    console.log("PASS mobile and desktop widths with no HTTP requests");
  } finally {
    await browser.close();
  }
}
(async () => {
  for (const engine of [chromium, firefox, webkit]) await test(engine);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
