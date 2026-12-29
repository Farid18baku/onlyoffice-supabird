'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../plugin/scripts/text.js');
require('../plugin/scripts/service.js');
const { createMock, KEY } = require('./mock.js');
const { PostText: T, connectSupaBird } = globalThis;

const setup = (tools = {}) => {
  const mock = createMock();
  const slept = [];
  const service = connectSupaBird(KEY, { request: mock.fetch, sleep: async (s) => slept.push(s), ...tools });
  return { mock, service, slept };
};
const post = (over = {}) => ({ parts: ['Hello'], set: 'set-a', networks: ['x'], when: 'draft', moment: '', picture: undefined, ...over });
const failsWith = (promise, pattern) => assert.rejects(promise, (e) => {
  assert.match(e.message, pattern);
  assert.doesNotMatch(e.message, new RegExp(KEY));
  return true;
});
const png = () => new Blob(['hello'], { type: 'image/png' });

// ---- Text ----

test('editor text is tidied to one blank line between paragraphs', () => {
  assert.equal(T.tidy('One \r\n\r\n\r\n\r\nTwo\u00a0here\u200b\u000bThree  \n\n'), 'One\n\nTwo here\nThree');
  assert.equal(T.tidy('\n\n\ta\u0007b'), 'ab');
  assert.equal(T.tidy(null), '');
});

test('X counts links as 23, wide characters and emoji as 2', () => {
  assert.equal(T.size('abc', 'x'), 3);
  assert.equal(T.size('see https://supabird.io/a/very/long/path/that/goes/on', 'x'), 27);
  assert.equal(T.size('日本', 'x'), 4);
  assert.equal(T.size('🚀', 'x'), 2);
  assert.equal(T.size('👩‍🚀👍🏽', 'x'), 4);
  assert.equal(T.size('🚀', 'linkedin'), 1);
});

test('the picked network with the least room decides', () => {
  assert.equal(T.strictest(['linkedin', 'bluesky']), 'bluesky');
  assert.equal(T.strictest([]), 'x');
  const rooms = [...T.NETWORKS.keys()].map(T.room);
  assert.deepEqual(rooms, [...rooms].sort((a, b) => a - b), 'the table is in order of room');
});

test('short text stays one post, empty text none', () => {
  assert.deepEqual(T.cut('One.\n\nTwo.', 'x'), ['One.\n\nTwo.']);
  assert.deepEqual(T.cut('  \n', 'x'), []);
});

test('a thread breaks between paragraphs first', () => {
  const [a, b] = ['a'.repeat(200), 'b'.repeat(200)];
  assert.deepEqual(T.cut(`${a}\n\n${b}`, 'x'), [a, b]);
});

test('a long paragraph breaks between sentences, keeping every word', () => {
  const text = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
  const parts = T.cut(text, 'x');
  assert.ok(parts.length > 2);
  assert.ok(parts.every((p) => T.size(p, 'x') <= 280 && p.endsWith('.')));
  assert.equal(parts.join(' '), text);
});

test('without sentences it breaks between words', () => {
  const text = Array.from({ length: 120 }, (_, i) => `word${i}`).join(' ');
  assert.equal(T.cut(text, 'x').join(' '), text);
});

test('words longer than a post are cut, and nothing is lost', () => {
  const text = `Start ${'z'.repeat(700)} end`;
  const parts = T.cut(text, 'x');
  assert.ok(parts.every((p) => T.size(p, 'x') <= 280));
  assert.equal(parts.join('').replace(/\s/g, ''), text.replace(/\s/g, ''));
});

test('decimals, links, emoji and wide text stay whole and within the limit', () => {
  const text = `${'Version 2.5 is out at https://supabird.io today 👩‍🚀. '.repeat(12)}${'長い文章です。'.repeat(80)}`;
  const parts = T.cut(text, 'x');
  assert.ok(parts.every((p) => T.size(p, 'x') <= 280));
  assert.ok(parts.every((p) => !/(^|\s)5 is|https:\/\/supabird$/.test(p)));
  assert.equal(parts.join('').replace(/\s/g, ''), text.replace(/\s/g, ''));
});

test('a very long document is cut quickly', () => {
  const start = Date.now();
  const parts = T.cut('A sentence of a very long document. '.repeat(30000), 'x');
  assert.ok(parts.length > 3000);
  assert.ok(Date.now() - start < 5000, `${Date.now() - start} ms`);
});

// ---- Form and request ----

test('a draft sends text, networks and set, and no time', () => {
  assert.deepEqual(T.payload(post()), { text: 'Hello', networks: ['x'], social_set: 'set-a' });
});

test('several parts are sent as a thread', () => {
  const sent = T.payload(post({ parts: ['One', 'Two'] }));
  assert.deepEqual(sent.thread, ['One', 'Two']);
  assert.ok(!('text' in sent));
});

test('next slot, time and picture are sent as the API expects, never post_now', () => {
  assert.equal(T.payload(post({ when: 'slot' })).next_slot, true);
  const sent = T.payload(post({ when: 'moment', moment: '2027-03-01T10:30' }), 'm-1');
  assert.equal(sent.scheduled_at, new Date('2027-03-01T10:30').toISOString());
  assert.deepEqual(sent.media_ids, ['m-1']);
  assert.ok(!('post_now' in sent) && !('next_slot' in sent));
});

test('what stops a post', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const stop = (over) => T.obstacle(post(over), now);
  assert.equal(stop({}), undefined);
  assert.match(stop({ parts: [] }), /no text/);
  assert.match(stop({ set: null }), /social set/);
  assert.match(stop({ networks: [] }), /network/);
  assert.match(stop({ parts: Array(26).fill('a') }), /26 posts.*25/);
  assert.match(stop({ parts: ['a'.repeat(25001)] }), /25,000/);
  assert.match(stop({ when: 'moment' }), /Set the date/);
  assert.match(stop({ when: 'moment', moment: '2026-01-01T10:00' }), /passed/);
  assert.match(stop({ when: 'moment', moment: '2029-01-01T10:00' }), /year/);
  assert.equal(stop({ when: 'moment', moment: '2027-02-01T10:00' }), undefined);
  assert.match(stop({ when: 'slot', networks: ['tiktok'] }), /TikTok/);
  assert.match(stop({ when: 'slot', networks: ['instagram'] }), /picture/);
  assert.equal(stop({ when: 'slot', networks: ['instagram'], picture: png() }), undefined);
  assert.equal(stop({ networks: ['tiktok', 'instagram'] }), undefined);
});

test('length warns without blocking', () => {
  const long = post({ parts: ['a'.repeat(400)], networks: ['x', 'linkedin'] });
  assert.deepEqual(T.tooLongFor(long), ['x']);
  assert.equal(T.obstacle(long), undefined);
});

// ---- Service ----

test('the account is read with the key as a bearer token', async () => {
  const { mock, service } = setup();
  assert.equal((await service.account()).name, 'Nora Lindqvist');
  assert.equal(mock.log[0].auth, `Bearer ${KEY}`);
  assert.equal((await service.sets()).length, 2);
});

test('drafts and scheduled posts go to their own addresses', async () => {
  const { mock, service } = setup();
  assert.equal((await service.saveDraft({ text: 'a' })).id, 'd-1');
  assert.equal((await service.schedule({ text: 'a' })).id, 'p-1');
  assert.deepEqual(mock.writes().map((w) => w.path), ['/v1/drafts', '/v1/posts']);
});

test('a picture is uploaded without the key', async () => {
  const { mock, service } = setup();
  assert.equal(await service.upload(png()), 'm-1');
  const upload = mock.log.find((l) => l.path === '/upload');
  assert.equal(upload.auth, undefined);
  assert.equal(upload.body.get('images').name, 'picture.png');
});

test('upload failures', async () => {
  let { mock, service } = setup();
  mock.next.push({ path: '/upload', status: 500, body: {} });
  await failsWith(service.upload(png()), /did not arrive/);
  ({ mock, service } = setup());
  mock.next.push({ path: '/v1/media', status: 201, body: { id: 'm-1', upload_url: 'http://insecure.example/u' } });
  await failsWith(service.upload(png()), /did not arrive/);
  assert.equal(mock.log.length, 1, 'nothing was sent to an insecure address');
  ({ mock, service } = setup());
  for (let i = 0; i < 30; i++) mock.next.push({ path: '/v1/media/m-1', status: 200, body: { status: 'pending' } });
  await failsWith(service.upload(png()), /did not arrive/);
});

test('202: the job is followed until it completes', async () => {
  const { mock, service, slept } = setup();
  mock.next.push({ path: '/v1/posts', status: 202, body: { job_id: 'j1' } });
  mock.next.push({ path: '/v1/jobs/j1', status: 200, body: { status: 'running' } });
  mock.next.push({ path: '/v1/jobs/j1', status: 200, body: { status: 'completed', http_status: 201, result: { id: 'p-job' } } });
  assert.equal((await service.schedule({})).id, 'p-job');
  assert.equal(slept.length, 2);
});

test('202: a failed job shows its reason', async () => {
  const { mock, service } = setup();
  const job = (body) => mock.next.push({ path: '/v1/posts', status: 202, body: { job_id: 'j1' } }, { path: '/v1/jobs/j1', status: 200, body });
  job({ status: 'completed', http_status: 402, result: { error: 'plan_required', message: 'x' } });
  await failsWith(service.schedule({}), /paid service/);
  job({ status: 'failed', error: 'The network refused the post.' });
  await failsWith(service.schedule({}), /^The network refused the post\.$/);
  job({ status: 'failed', error: { error: 'no_free_slot', message: 'x' } });
  await failsWith(service.schedule({}), /slots/);
  job({ status: 'failed' });
  await failsWith(service.schedule({}), /refused/);
});

test('202: a job that never ends says to check SupaBird', async () => {
  const { mock, service } = setup();
  mock.next.push({ path: '/v1/posts', status: 202, body: { job_id: 'j1' } });
  for (let i = 0; i < 60; i++) mock.next.push({ path: '/v1/jobs/j1', status: 200, body: { status: 'running' } });
  await failsWith(service.schedule({}), /longer than usual.*look in SupaBird before/);
});

test('429: waits as long as asked and tries again', async () => {
  const waits = [];
  const { mock, service, slept } = setup({ waiting: (s) => waits.push(s) });
  mock.next.push({ path: '/v1/me', status: 429, body: { error: 'rate_limited' }, headers: { 'Retry-After': '7' } });
  assert.equal((await service.account()).plan, 'pro');
  assert.deepEqual([slept, waits], [[7], [7]]);
});

test('429: gives up after two retries, or at once when the wait is long', async () => {
  const limited = (s) => ({ path: '/v1/me', status: 429, body: { error: 'rate_limited' }, headers: { 'Retry-After': String(s) } });
  const { mock, service, slept } = setup();
  mock.next.push(limited(1), limited(1), limited(3));
  await failsWith(service.account(), /again in 3 seconds/);
  assert.equal(slept.length, 2);
  mock.next.push(limited(3600));
  await failsWith(service.account(), /again in 3600 seconds/);
  assert.equal(slept.length, 2);
});

const refusals = [
  [401, 'invalid_api_key', /doesn't know this API key/],
  [401, 'missing_credentials', /doesn't know this API key/],
  [402, 'plan_required', /paid service/],
  [402, 'credits_exhausted', /no SupaBird credits/],
  [422, 'social_set_required', /which social set/],
  [404, 'social_set_not_found', /deleted/],
  [403, 'social_set_paused', /on pause/],
  [409, 'no_free_slot', /slots/],
  [422, 'media_expired', /send again/],
  [413, 'payload_too_large', /more than SupaBird accepts/],
  [500, 'error', /has a problem.*may have been saved/],
  [422, 'media_not_supported', /^X can't take these files\.$/],
];
for (const [status, code, pattern] of refusals) {
  test(`API error ${status} ${code}`, async () => {
    const { mock, service } = setup();
    mock.next.push({ path: '/v1/drafts', status, body: { error: code, message: "X can't take these files." } });
    await failsWith(service.saveDraft({}), pattern);
  });
}

test('a blocked or missing network gets a clear message', async () => {
  const { mock, service } = setup();
  mock.next.push({ path: '/v1/me', fail: true });
  await failsWith(service.account(), /No answer from api\.supabird\.io.*blocks/);
});

test('a request that gets no answer times out', async () => {
  const request = (url, { signal }) => new Promise((_, reject) => {
    const alive = setTimeout(() => {}, 5000); // the signal's own timer does not keep Node running
    signal.addEventListener('abort', () => { clearTimeout(alive); reject(new Error('aborted')); });
  });
  await failsWith(connectSupaBird(KEY, { request, patience: 20 }).account(), /No answer/);
});

test('an answer that is not JSON is reported', async () => {
  const reply = (status) => async () => new Response('<html>proxy</html>', { status });
  await failsWith(connectSupaBird(KEY, { request: reply(200) }).account(), /proxy or a sign-in page/);
  await failsWith(connectSupaBird(KEY, { request: reply(502) }).account(), /has a problem/);
});
