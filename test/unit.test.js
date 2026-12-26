'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SupaBirdClient, describeError } = require('../plugin/scripts/api.js');
const P = require('../plugin/scripts/post.js');
const { createMock, KEY } = require('./mock.js');

const setup = (options = {}) => {
  const mock = createMock();
  const slept = [];
  const client = new SupaBirdClient({ apiKey: KEY, fetch: mock.fetch, sleep: async (ms) => slept.push(ms), ...options });
  return { mock, client, slept };
};
const form = (over = {}) => ({ text: 'Hello', thread: null, socialSetId: 'set-a', networks: ['x'], mode: 'draft', time: '', hasImage: false, ...over });
const rejectsWith = async (promise, pattern) => {
  await assert.rejects(promise, (e) => {
    assert.match(describeError(e), pattern);
    assert.doesNotMatch(describeError(e), new RegExp(KEY));
    return true;
  });
};

// ---- Text ----

test('editor text is cleaned to one blank line between paragraphs', () => {
  assert.equal(P.cleanText('One \r\n\r\n\r\n\r\nTwo\u00a0here\u200b\u000bThree  \n\n'), 'One\n\nTwo here\nThree');
  assert.equal(P.cleanText(null), '');
});

test('X counts links as 23 and wide characters as 2', () => {
  assert.equal(P.textLength('abc', 'x'), 3);
  assert.equal(P.textLength('see https://supabird.io/a/very/long/path/that/goes/on', 'x'), 27);
  assert.equal(P.textLength('日本', 'x'), 4);
  assert.equal(P.textLength('🚀', 'x'), 2);
  assert.equal(P.textLength('🚀', 'linkedin'), 1);
});

test('the tightest picked network sets the split limit', () => {
  assert.deepEqual(P.tightest(['linkedin', 'bluesky']), { network: 'bluesky', limit: 300 });
  assert.deepEqual(P.tightest([]), { network: 'x', limit: 280 });
});

test('short text stays one post', () => {
  assert.deepEqual(P.splitThread('One.\n\nTwo.', 280, 'x'), ['One.\n\nTwo.']);
});

test('a thread breaks between paragraphs first', () => {
  const a = 'a'.repeat(200);
  const b = 'b'.repeat(200);
  assert.deepEqual(P.splitThread(`${a}\n\n${b}`, 280, 'x'), [a, b]);
});

test('a long paragraph breaks between sentences, keeping every word', () => {
  const text = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
  const parts = P.splitThread(text, 280, 'x');
  assert.ok(parts.length > 2);
  assert.ok(parts.every((p) => P.textLength(p, 'x') <= 280 && p.endsWith('.')));
  assert.equal(parts.join(' '), text);
});

test('words longer than a post are cut, and nothing is lost', () => {
  const text = `Start ${'z'.repeat(700)} end`;
  const parts = P.splitThread(text, 280, 'x');
  assert.ok(parts.every((p) => P.textLength(p, 'x') <= 280));
  assert.equal(parts.join('').replace(/\s/g, ''), text.replace(/\s/g, ''));
});

test('splitting keeps decimals, links and wide text whole and within the limit', () => {
  const text = `${'Version 2.5 is out at https://supabird.io today. '.repeat(12)}${'長い文章です。'.repeat(40)}`;
  const parts = P.splitThread(text, 280, 'x');
  assert.ok(parts.every((p) => P.textLength(p, 'x') <= 280));
  assert.equal(parts.join('').replace(/\s/g, ''), text.replace(/\s/g, ''));
});

// ---- Form and request ----

test('a draft sends text, networks and set, and no time', () => {
  assert.deepEqual(P.buildRequest(form()), { draft: true, body: { text: 'Hello', networks: ['x'], social_set: 'set-a' } });
});

test('a thread is sent as a thread, a single part as text', () => {
  assert.deepEqual(P.buildRequest(form({ thread: ['One', ' ', 'Two'] })).body.thread, ['One', 'Two']);
  assert.equal(P.buildRequest(form({ thread: ['Only'] })).body.text, 'Only');
});

test('next slot and date are sent as the API expects, never post_now', () => {
  assert.equal(P.buildRequest(form({ mode: 'next' })).body.next_slot, true);
  const body = P.buildRequest(form({ mode: 'time', time: '2027-03-01T10:30' }), 'm-1').body;
  assert.equal(body.scheduled_at, new Date('2027-03-01T10:30').toISOString());
  assert.deepEqual(body.media_ids, ['m-1']);
  assert.ok(!('post_now' in body));
});

test('form problems', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const problem = (over) => P.formProblem(form(over), now);
  assert.equal(problem({}), '');
  assert.match(problem({ text: '  ' }), /Write some text/);
  assert.match(problem({ socialSetId: '' }), /social set/);
  assert.match(problem({ networks: [] }), /network/);
  assert.match(problem({ thread: Array(26).fill('a') }), /25 posts/);
  assert.match(problem({ text: 'a'.repeat(25001) }), /25,000/);
  assert.match(problem({ mode: 'time' }), /Pick a date/);
  assert.match(problem({ mode: 'time', time: '2026-01-01T10:00' }), /future/);
  assert.match(problem({ mode: 'time', time: '2029-01-01T10:00' }), /within a year/);
  assert.match(problem({ mode: 'next', networks: ['tiktok'] }), /TikTok/);
  assert.match(problem({ mode: 'next', networks: ['instagram'] }), /image/);
  assert.equal(problem({ mode: 'next', networks: ['instagram'], hasImage: true }), '');
  assert.equal(problem({ networks: ['tiktok', 'instagram'] }), '');
});

test('length notes warn without blocking', () => {
  const long = form({ text: 'a'.repeat(400), networks: ['x', 'linkedin'] });
  assert.deepEqual(P.lengthNotes(long), ['X: over 280 characters.']);
  assert.equal(P.formProblem(long), '');
});

test('only networks the API can post to are offered', () => {
  const set = { socials: [{ network: 'x' }, { network: 'youtube' }, { network: 'linkedin', api_can_post: false }] };
  assert.deepEqual(P.postableSocials(set).map((s) => s.network), ['x']);
  assert.deepEqual(P.postableSocials(undefined), []);
});

test('pictures: only the image types SupaBird takes', () => {
  assert.equal(P.imageBlob('data:image/png;base64,aGVsbG8=').size, 5);
  assert.equal(P.imageBlob('data:image/svg+xml;base64,aGVsbG8='), null);
  assert.equal(P.imageBlob('https://example.com/a.png'), null);
});

// ---- API ----

test('connection test reads the account with the key as a bearer token', async () => {
  const { mock, client } = setup();
  assert.equal((await client.me()).name, 'Alex Rivera');
  assert.equal(mock.log[0].auth, `Bearer ${KEY}`);
  assert.equal((await client.socialSets()).length, 2);
});

test('saving a draft', async () => {
  const { mock, client } = setup();
  const result = await P.submit(client, form(), null);
  assert.deepEqual([result.draft, result.id, mock.writes()[0].path], [true, 'd-1', '/v1/drafts']);
});

test('scheduling, with skipped networks reported', async () => {
  const { mock, client } = setup();
  mock.next.push({ path: '/v1/posts', status: 201, body: { id: 'p-9', scheduled_at: '2027-02-01T08:00:00Z', cross_post: { skipped: [{ network: 'linkedin', reason: 'Not connected.' }] } } });
  const result = await P.submit(client, form({ mode: 'next', networks: ['x', 'linkedin'] }), null);
  assert.deepEqual(result.notes, ['LinkedIn: Not connected.']);
});

test('a picture is uploaded without the key, then attached', async () => {
  const { mock, client } = setup();
  await P.submit(client, form({ hasImage: true }), P.imageBlob('data:image/png;base64,aGVsbG8='));
  const upload = mock.log.find((l) => l.path === '/upload');
  assert.equal(upload.auth, undefined);
  assert.equal(upload.body.get('images').name, 'image.png');
  assert.deepEqual(mock.writes().at(-1).body.media_ids, ['m-1']);
});

test('upload failures', async () => {
  const image = () => P.imageBlob('data:image/png;base64,aGVsbG8=');
  let { mock, client } = setup();
  mock.next.push({ path: '/upload', status: 500, body: {} });
  await rejectsWith(client.uploadImage(image(), 'a.png'), /had a problem/);
  ({ mock, client } = setup());
  mock.next.push({ path: '/v1/media', status: 201, body: { id: 'm-1', upload_url: 'http://insecure.example/u' } });
  await rejectsWith(client.uploadImage(image(), 'a.png'), /had a problem|Could not start/);
  ({ mock, client } = setup({ pollMs: 0 }));
  for (let i = 0; i < 30; i++) mock.next.push({ path: '/v1/media/m-1', status: 200, body: { status: 'pending' } });
  await rejectsWith(client.uploadImage(image(), 'a.png'), /had a problem|did not finish/);
});

test('202: the job is polled until it completes', async () => {
  const { mock, client, slept } = setup();
  mock.next.push({ path: '/v1/posts', status: 202, body: { job_id: 'j1' } });
  mock.next.push({ path: '/v1/jobs/j1', status: 200, body: { status: 'running' } });
  mock.next.push({ path: '/v1/jobs/j1', status: 200, body: { status: 'completed', http_status: 201, result: { id: 'p-job' } } });
  assert.equal((await client.createPost({})).id, 'p-job');
  assert.equal(slept.length, 2);
});

test('202: a failed job shows its reason', async () => {
  const { mock, client } = setup();
  mock.next.push({ path: '/v1/posts', status: 202, body: { job_id: 'j1' } });
  mock.next.push({ path: '/v1/jobs/j1', status: 200, body: { status: 'completed', http_status: 402, result: { error: 'plan_required', message: 'x' } } });
  await rejectsWith(client.createPost({}), /paid app with a free trial/);
  mock.next.push({ path: '/v1/posts', status: 202, body: { job_id: 'j2' } });
  mock.next.push({ path: '/v1/jobs/j2', status: 200, body: { status: 'failed', error: 'The network refused the post.' } });
  await rejectsWith(client.createPost({}), /refused the post/);
});

test('202: a job that never ends says to check SupaBird', async () => {
  const { mock, client } = setup();
  mock.next.push({ path: '/v1/posts', status: 202, body: { job_id: 'j1' } });
  for (let i = 0; i < 60; i++) mock.next.push({ path: '/v1/jobs/j1', status: 200, body: { status: 'running' } });
  await rejectsWith(client.createPost({}), /still working.*before sending again/);
});

test('429: waits for Retry-After and tries again', async () => {
  const waits = [];
  const { mock, client, slept } = setup({ onWait: (s) => waits.push(s) });
  mock.next.push({ path: '/v1/me', status: 429, body: { error: 'rate_limited' }, headers: { 'Retry-After': '7' } });
  assert.equal((await client.me()).plan, 'pro');
  assert.deepEqual([slept, waits], [[7000], [7]]);
});

test('429: gives up after two retries, or at once when the wait is long', async () => {
  const limited = (seconds) => ({ path: '/v1/me', status: 429, body: { error: 'rate_limited' }, headers: { 'Retry-After': String(seconds) } });
  const { mock, client, slept } = setup();
  mock.next.push(limited(1), limited(1), limited(3));
  await rejectsWith(client.me(), /Try again in 3 seconds/);
  assert.equal(slept.length, 2);
  mock.next.push(limited(3600));
  await rejectsWith(client.me(), /Try again in 3600 seconds/);
  assert.equal(slept.length, 2);
});

const errors = [
  [401, 'invalid_api_key', /rejected this API key/],
  [401, 'missing_credentials', /rejected this API key/],
  [402, 'plan_required', /there is no free plan/],
  [402, 'credits_exhausted', /credits are used up/],
  [422, 'social_set_required', /several social sets/],
  [404, 'social_set_not_found', /no longer exists/],
  [403, 'social_set_paused', /paused/],
  [409, 'no_free_slot', /No free posting slot/],
  [422, 'media_expired', /upload expired/],
  [413, 'payload_too_large', /too large/],
  [500, 'error', /had a problem/],
  [422, 'media_not_supported', /X can't take these files/],
];
for (const [status, code, pattern] of errors) {
  test(`API error ${status} ${code}`, async () => {
    const { mock, client } = setup();
    mock.next.push({ path: '/v1/drafts', status, body: { error: code, message: "X can't take these files." } });
    await rejectsWith(client.createDraft({}), pattern);
  });
}

test('a blocked or missing network gets a clear message', async () => {
  const { mock, client } = setup();
  mock.next.push({ path: '/v1/me', fail: true });
  await rejectsWith(client.me(), /Could not reach SupaBird.*blocking/);
});

test('a request that gets no answer times out', async () => {
  const fetch = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  await rejectsWith(new SupaBirdClient({ apiKey: KEY, fetch, timeoutMs: 20 }).me(), /Could not reach SupaBird/);
});

test('an answer that is not JSON is reported', async () => {
  const fetch = async () => new Response('<html>proxy</html>', { status: 200 });
  await rejectsWith(new SupaBirdClient({ apiKey: KEY, fetch }).me(), /could not read/);
  const gateway = async () => new Response('<html>', { status: 502 });
  await rejectsWith(new SupaBirdClient({ apiKey: KEY, fetch: gateway }).me(), /had a problem/);
});
