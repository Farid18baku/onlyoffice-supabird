'use strict';
// Sharp captures for the marketplace images, from the real editor with the mock API (account "Alex Rivera").
// Prepare the server with: sh test/setup-container.sh <container> captures
//   node test/captures.js            writes test/screens/hi-*.png at 2x
const path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createMock, KEY } = require('./mock.js');

const DS = process.env.DS_URL || 'http://127.0.0.1:58223';
const SIZE = { width: 1300, height: Number(process.env.HEIGHT) || 1000 };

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
  await panel.locator('#connect').click();
  await panel.locator('#compose:not([hidden])').waitFor();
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
  await panel.locator('#reload').click();
  await page.waitForTimeout(1500);
  assert.equal(await panel.locator('#source').innerText(), 'Selected text');
}

async function shot(page, panel, name) {
  await panel.evaluate(() => {
    document.activeElement.blur();
    window.scrollTo(0, 0);
  });
  await page.mouse.move(5, SIZE.height - 5);
  await page.waitForTimeout(1500);
  const fits = await panel.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight);
  await page.screenshot({ path: path.join(__dirname, 'screens', `${name}.png`) });
  console.log(name, fits ? 'whole panel visible' : 'PANEL NEEDS SCROLLING');
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  try {
    for (const theme of ['light', 'dark']) {
      const { context, page, panel, mock } = await open(browser, theme);
      await take(page, panel, 1, 1);
      if (theme === 'light') await shot(page, panel, 'hi-1-send-form');
      await panel.locator('#send').click();
      await panel.locator('#status').filter({ hasText: 'Draft saved' }).waitFor();
      assert.equal(mock.writes().at(-1).path, '/v1/drafts');
      await shot(page, panel, theme === 'light' ? 'hi-4-draft-saved-light' : 'hi-3-draft-saved-dark');
      if (theme === 'light') {
        await take(page, panel, 2, 4);
        await panel.locator('#split').click();
        await panel.evaluate(() => { document.getElementById('status').hidden = true; });
        console.log('posts in the thread:', await panel.locator('#parts textarea').count());
        await shot(page, panel, 'hi-2-thread');
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
