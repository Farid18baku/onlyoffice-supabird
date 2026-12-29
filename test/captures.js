'use strict';
// The marketplace screenshots: plain captures of the plugin in the real editor, with the mock API and invented text.
// Prepare the server with: sh test/setup-container.sh <container> captures
//   node test/captures.js            writes plugin/resources/store/screenshots/screen_*.png at 2x
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createMock, KEY } = require('./mock.js');

const DS = process.env.DS_URL || 'http://127.0.0.1:58223';
const SIZE = { width: 1280, height: 920 };
const OUT = path.join(__dirname, '..', 'plugin', 'resources', 'store', 'screenshots');

async function open(browser, theme) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 2 });
  const mock = createMock();
  await context.route('https://api.supabird.io/**', async (route) => {
    const request = route.request();
    const answer = mock.handle({ method: request.method(), url: request.url(), headers: await request.allHeaders(), body: request.postDataJSON() });
    await route.fulfill({
      status: answer.status,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify(answer.body),
    });
  });
  const page = await context.newPage();
  await page.goto(`${DS}/web-apps/sbtest/host.html?theme=${theme}`);
  const frame = async (part) => {
    for (let i = 0; i < 120; i++) {
      const found = page.frames().find((f) => f.url().includes(part));
      if (found) return found;
      await page.waitForTimeout(500);
    }
    throw new Error(`No frame ${part}`);
  };
  const editor = await frame('documenteditor/main');
  await editor.getByText('Plugins', { exact: true }).first().click({ timeout: 60000 });
  await editor.getByText('SupaBird', { exact: true }).first().click();
  const panel = await frame('sbtest/index.html');
  await panel.locator('#key').fill(KEY);
  await panel.locator('#check').click();
  await panel.locator('#write:not([hidden])').waitFor();
  await page.waitForTimeout(2500);
  // Home shows the usual toolbar; the panel stays open.
  await editor.getByText('Home', { exact: true }).first().click();
  return { context, page, panel, mock };
}

// Selects paragraphs `from` to `to` (0 is the heading), then takes them into the panel.
async function take(page, panel, from, to) {
  await panel.evaluate(([from, to]) => new Promise((resolve) => {
    window.Asc.scope.range = [from, to];
    window.Asc.plugin.callCommand(function () {
      var doc = Api.GetDocument();
      var first = doc.GetElement(Asc.scope.range[0]).GetRange();
      first.ExpandTo(doc.GetElement(Asc.scope.range[1]).GetRange()).Select();
    }, false, true, resolve);
  }), [from, to]);
  await page.waitForTimeout(800);
  await panel.locator('#read').click();
  await page.waitForTimeout(1500);
  assert.equal(await panel.locator('#source').innerText(), 'Text you selected');
}

async function shot(page, panel, name) {
  await panel.evaluate(() => {
    document.activeElement.blur();
    window.scrollTo(0, 0);
  });
  await page.mouse.move(5, SIZE.height - 5);
  await page.waitForTimeout(1500);
  const fits = await panel.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log(name, fits ? 'whole panel visible' : 'PANEL NEEDS SCROLLING');
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const passage = async () => {
    const { context, page, panel } = await open(browser, 'light');
    await take(page, panel, 1, 1);
    await shot(page, panel, 'screen_1');
    await context.close();
  };
  const thread = async () => {
    const { context, page, panel } = await open(browser, 'light');
    await take(page, panel, 1, 3);
    await panel.locator('#toThread').click();
    await shot(page, panel, 'screen_2');
    await context.close();
  };
  const saved = async () => {
    const { context, page, panel, mock } = await open(browser, 'dark');
    await take(page, panel, 1, 1);
    await panel.locator('#go').click();
    await panel.locator('#message').filter({ hasText: 'The draft is in SupaBird' }).waitFor();
    assert.equal(mock.writes().at(-1).path, '/v1/drafts');
    await shot(page, panel, 'screen_3');
    await context.close();
  };
  try {
    await Promise.all([passage(), thread(), saved()]);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
