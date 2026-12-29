'use strict';
// Runs the plugin inside a real ONLYOFFICE Document Server with a headless Chromium.
//   node test/editor.e2e.js                     mock SupaBird API, both themes, screenshots in test/screens
//   node test/editor.e2e.js --live <keyfile>    real API: only reads and saves a draft
// Needs `playwright` and a server prepared with test/setup-container.sh (DS_URL, default http://127.0.0.1:58223).
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createMock, KEY } = require('./mock.js');

const DS = process.env.DS_URL || 'http://127.0.0.1:58223';
const SHOTS = path.join(__dirname, 'screens');
const live = process.argv[2] === '--live';
const P2 = 'It makes planning a week of posts much faster, and the calendar now shows every network side by side.';
const TEXT = '#parts textarea >> nth=0';
let checks = 0;
const check = (ok, what) => {
  assert.ok(ok, what);
  checks++;
  console.log('  ok', what);
};

// A marketplace install serves the plugin from another origin than the editor; these files stand in for that.
const OTHER = 'https://plugins.example/supabird/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };

async function open(browser, theme, pluginsUrl) {
  const context = await browser.newContext({ viewport: { width: 1300, height: 800 } });
  const mock = createMock();
  const seen = [];
  await context.route(`${OTHER}**`, async (route) => {
    const file = path.join(__dirname, '..', 'plugin', new URL(route.request().url()).pathname.replace('/supabird/', ''));
    if (!fs.existsSync(file)) return route.fulfill({ status: 404 });
    await route.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(file)], headers: { 'access-control-allow-origin': '*' } });
  });
  await context.route('https://api.supabird.io/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    seen.push(`${request.method()} ${pathname}`);
    if (live) {
      // Guard: the live account is real, so nothing but reads, drafts and draft pictures may leave.
      const allowed = request.method() !== 'POST' || /^\/v1\/(drafts|media)$/.test(pathname) || !pathname.startsWith('/v1/');
      return allowed ? route.continue() : route.abort();
    }
    let body = null;
    try {
      body = request.postDataJSON();
    } catch {
      // multipart upload
    }
    let answer;
    try {
      answer = mock.handle({ method: request.method(), url: request.url(), headers: await request.allHeaders(), body });
    } catch {
      return route.abort('blockedbyclient');
    }
    await route.fulfill({
      status: answer.status,
      headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Retry-After', 'content-type': 'application/json', ...answer.headers },
      body: JSON.stringify(answer.body),
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${DS}/web-apps/sbtest/host.html?theme=${theme}${pluginsUrl ? `&plugins=${encodeURIComponent(pluginsUrl)}` : ''}`);
  const editor = await frame(page, 'documenteditor/main');
  await editor.getByText('Plugins', { exact: true }).first().click({ timeout: 60000 });
  await editor.getByText('SupaBird', { exact: true }).first().click();
  const panel = await frame(page, pluginsUrl ? `${pluginsUrl}index.html` : 'sbtest/index.html');
  await panel.locator('#connect:not([hidden])').waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
  return { context, page, panel, mock, seen, errors };
}

async function frame(page, part) {
  for (let i = 0; i < 120; i++) {
    const found = page.frames().find((f) => f.url().includes(part));
    if (found) return found;
    await page.waitForTimeout(500);
  }
  throw new Error(`No frame ${part}`);
}

const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
const value = (panel, selector) => panel.locator(selector).inputValue();
const status = async (panel, pattern) => {
  await panel.locator('#message').filter({ hasText: pattern }).waitFor({ timeout: 30000 });
  return panel.locator('#message').innerText();
};
const reload = async (page, panel) => {
  await panel.locator('#read').click();
  await page.waitForTimeout(1200);
};
// Real mouse actions on the document: the page is at a fixed place in a 1300x800 window.
const selectParagraph = (page) => page.mouse.click(300, 267, { clickCount: 3 });
const clickAway = (page) => page.mouse.click(600, 600);
const clickPicture = (page) => page.mouse.click(290, 325);

async function mockRun(browser, theme) {
  console.log(`Theme: ${theme}`);
  const { context, page, panel, mock, seen, errors } = await open(browser, theme);
  check((await panel.evaluate(() => document.documentElement.classList.contains('dark'))) === (theme === 'dark'), `panel uses the ${theme} theme`);
  check((await panel.locator('#key').getAttribute('type')) === 'password', 'key field is masked');
  await shot(page, `${theme}-1-first-run`);

  await panel.locator('#key').fill('sb_live_wrong');
  await panel.locator('#check').click();
  await status(panel, /doesn't know this API key/);
  check(true, 'a wrong key is refused with a clear message');
  await panel.locator('#key').fill(KEY);
  await panel.locator('#check').click();
  await panel.locator('#write:not([hidden])').waitFor();
  await page.waitForTimeout(1500);
  check((await panel.locator('#account').innerText()) === 'Account: Nora Lindqvist, @example_bakery', 'shows the account name');
  let text = await value(panel, TEXT);
  check(text.startsWith('We shipped') && text.includes(P2) && text.endsWith('https://supabird.io'), 'nothing selected: takes the whole document');
  check(!/\n{3}/.test(text), 'one blank line between paragraphs');

  await selectParagraph(page);
  await page.waitForTimeout(500);
  await reload(page, panel);
  check((await value(panel, TEXT)) === P2, 'takes the text selected with the mouse');
  check((await panel.locator('#source').innerText()) === 'Text you selected', 'says it is the selection');
  await shot(page, `${theme}-2-send-form`);

  await panel.locator('#go').click();
  await status(panel, /draft is in SupaBird/);
  let sent = mock.writes().at(-1);
  check(sent.path === '/v1/drafts' && sent.body.text === P2, 'draft saved with the selected text');
  check(sent.body.networks.join() === 'x,linkedin' && sent.body.social_set === 'set-a', 'with the picked networks and social set');
  await shot(page, `${theme}-3-draft-saved`);
  check((await value(panel, TEXT)) === P2 && (await panel.locator('#go').isDisabled()), 'the saved text stays and cannot be sent twice');

  await clickAway(page);
  await clickPicture(page);
  await page.waitForTimeout(500);
  await reload(page, panel);
  check(await panel.locator('#picture').isVisible(), 'a clicked picture is offered as attachment');
  text = await value(panel, TEXT);
  check(text.includes(P2), 'the whole document text comes with it when the panel was empty');
  await shot(page, `${theme}-4-picture`);
  await panel.locator('#go').click();
  await status(panel, /draft is in SupaBird/);
  sent = mock.writes().at(-1);
  check(sent.body.media_ids?.[0] === 'm-1' && seen.includes('POST /upload'), 'picture uploaded and attached to the draft');
  check(mock.log.find((l) => l.path === '/upload').auth === undefined, 'no key sent to the upload link');

  const long = Array.from({ length: 24 }, (_, i) => `Point ${i + 1} of the update is worth a line.`).join(' ');
  await panel.locator(TEXT).fill(long);
  await panel.locator('#toThread').click();
  const parts = await panel.locator('#parts textarea').count();
  check(parts >= 4, `long text is offered as a thread (${parts} posts)`);
  await shot(page, `${theme}-5-thread`);
  const clipped = await panel.locator('#parts textarea').evaluateAll((areas) => areas.filter((t) => t.scrollHeight > t.clientHeight + 1).length);
  check(clipped === 0, 'every post of the thread is shown in full');
  await panel.locator('#go').click();
  await status(panel, /draft is in SupaBird/);
  check(mock.writes().at(-1).body.thread.length === parts, 'the thread is saved as a thread');

  await panel.locator('#toSingle').click();
  await panel.locator(TEXT).fill('Scheduling test');
  await panel.locator('input[value="moment"]').check();
  check(await panel.locator('#go').isDisabled(), 'cannot schedule without a time');
  await panel.locator('#moment').fill('2027-03-01T10:30');
  await panel.locator('#go').click();
  await status(panel, /Scheduled:/);
  check(mock.writes().at(-1).body.scheduled_at?.startsWith('2027-03-01'), 'scheduled at the chosen time (mock only)');

  for (const [answer, pattern] of [
    [{ status: 402, body: { error: 'plan_required' } }, /paid service/],
    [{ fail: true }, /No answer from api\.supabird\.io[\s\S]*look in SupaBird before you try again/],
  ]) {
    await panel.locator(TEXT).fill('Error test');
    mock.next.push({ path: '/v1/drafts', ...answer });
    await panel.locator('#go').click();
    await status(panel, pattern);
    check((await value(panel, TEXT)) === 'Error test', `error shown and text kept: ${pattern.source.slice(0, 30)}`);
  }
  await shot(page, `${theme}-6-network-blocked`);

  await panel.locator('#forget').click();
  await status(panel, /no longer has the key/);
  check((await panel.evaluate(() => localStorage.getItem('supabird-plugin/key'))) === null, 'Sign out removes the key');
  await shot(page, `${theme}-7-disconnected`);
  check(!seen.some((s) => s === 'POST /v1/posts') || mock.writes().filter((w) => w.path === '/v1/posts').length === 1, 'only the one chosen schedule used /v1/posts');
  check(errors.length === 0, `no page errors ${errors.join('; ')}`);
  await context.close();
}

// Switching the editor's theme while the panel is open.
async function themeSwitch(browser) {
  console.log('Theme switch with the panel open');
  const { context, page, panel } = await open(browser, 'light');
  const editor = await frame(page, 'documenteditor/main');
  await editor.getByText('View', { exact: true }).first().click();
  await editor.locator('#slot-btn-interface-theme button, [id*="interface-theme"] button').first().click();
  await editor.getByText('Dark', { exact: true }).first().click();
  await page.waitForTimeout(2000);
  check(await panel.evaluate(() => document.documentElement.classList.contains('dark') && document.getElementById('feather').src.includes('/dark/')), 'the open panel follows the switch to dark');
  await shot(page, 'switched-to-dark');
  await context.close();
}

// Installed as from the marketplace: the plugin's page is on another origin than the editor.
async function otherOrigin(browser) {
  console.log('Plugin served from another origin');
  const { context, page, panel, mock, errors } = await open(browser, 'light', OTHER);
  await panel.locator('#key').fill(KEY);
  await panel.locator('#check').click();
  await panel.locator('#write:not([hidden])').waitFor();
  await page.waitForTimeout(1500);
  check((await value(panel, TEXT)).includes(P2), 'reads the document across origins');
  // Keyboard: after a scroll, Playwright's pointer can miss inside a cross-origin frame.
  await panel.locator('#go').press('Enter');
  await status(panel, /draft is in SupaBird/);
  check(mock.writes().at(-1).path === '/v1/drafts', 'saves a draft across origins');
  check(errors.length === 0, `no page errors ${errors.join('; ')}`);
  await context.close();
}

// The real API: reads, one text draft and one picture draft. Never schedules or posts.
async function liveRun(browser, keyFile) {
  const key = fs.readFileSync(keyFile, 'utf8').trim();
  const { context, page, panel, seen, errors } = await open(browser, 'light');
  await panel.locator('#key').fill(key);
  await panel.locator('#check').click();
  await panel.locator('#write:not([hidden])').waitFor({ timeout: 45000 });
  await page.waitForTimeout(1500);
  check(/^Account: /.test(await panel.locator('#account').innerText()), `live: ${await panel.locator('#account').innerText()}`);
  check(await panel.locator('input[value="draft"]').isChecked(), 'Save as draft is the default');
  for (const withPicture of [false, true]) {
    if (withPicture) {
      await clickAway(page);
      await clickPicture(page);
      await page.waitForTimeout(500);
      await reload(page, panel);
      check(await panel.locator('#picture').isVisible(), 'live: picture offered');
    }
    await panel.locator(TEXT).fill(`Integration test draft from the ONLYOFFICE plugin${withPicture ? ' with a picture' : ''}, do not publish.`);
    check(await panel.locator('input[value="draft"]').isChecked(), 'sending as a draft');
    await panel.locator('#go').click();
    const said = await status(panel, /draft is in SupaBird|again|refused|blocks/i);
    check(/draft is in SupaBird/.test(said), `live: ${said.split('\n')[0]}`);
  }
  await shot(page, 'live-draft-saved');
  await panel.locator('#forget').click();
  await status(panel, /no longer has the key/);
  console.log('  requests:', [...new Set(seen)].join(', '));
  check(!seen.includes('POST /v1/posts'), 'nothing was scheduled or posted');
  check(errors.length === 0, `no page errors ${errors.join('; ')}`);
  await context.close();
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  try {
    if (live) await liveRun(browser, process.argv[3]);
    else {
      // Side by side: each run has its own browser context and its own document.
      await Promise.all([mockRun(browser, 'light'), mockRun(browser, 'dark'), themeSwitch(browser), otherOrigin(browser)]);
    }
    console.log(`${checks} checks passed`);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message.replace(/sb_live_\w+/g, 'sb_live_***'));
  process.exit(1);
});
