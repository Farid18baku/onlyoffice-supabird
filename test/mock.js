'use strict';
// A stand-in for the SupaBird API, so tests never touch a real account. `handle` answers one request;
// unit tests reach it through `fetch`, the editor test through Playwright's request routing.
const KEY = 'sb_live_mockkey';

function createMock() {
  const social = (network, on) => ({ network, username: 'example_bakery', on_for_new_posts: on, api_can_post: true, needs_reconnect: false });
  const mock = {
    log: [],
    next: [], // queued answers: { path, status, body, headers }, or { path, fail: true } for no answer
    sets: [
      { id: 'set-a', name: 'Nora Lindqvist', is_default: true, socials: [social('x', true), social('linkedin', true), social('threads', false), social('instagram', false), social('tiktok', false)] },
      { id: 'set-b', name: 'Harbour Bakery, wholesale', is_default: false, socials: [social('bluesky', true)] },
    ],
  };
  const json = (status, body, headers = {}) => ({ status, body, headers });

  mock.handle = ({ method, url, headers = {}, body }) => {
    const path = new URL(url).pathname;
    const auth = headers.Authorization || headers.authorization;
    mock.log.push({ method, path, auth, body });
    const i = mock.next.findIndex((n) => !n.path || n.path === path);
    if (i >= 0) {
      const [n] = mock.next.splice(i, 1);
      if (n.fail) throw new TypeError('Failed to fetch');
      return json(n.status, n.body, n.headers);
    }
    if (path === '/upload') return json(auth ? 400 : 200, {});
    if (auth !== `Bearer ${KEY}`) return json(401, { error: 'invalid_api_key', message: 'This API key is not valid.' });
    if (path === '/v1/me') return json(200, { name: 'Nora Lindqvist', x_username: 'example_bakery', plan: 'pro' });
    if (path === '/v1/social-sets') return json(200, { data: mock.sets });
    if (path === '/v1/drafts') return json(201, { id: 'd-1', status: 'unscheduled', warnings: [] });
    if (path === '/v1/posts') return json(201, { id: 'p-1', status: 'scheduled', scheduled_at: body.scheduled_at || '2027-01-04T09:00:00.000Z', cross_post: { skipped: [], warnings: [] } });
    if (path === '/v1/media') return json(201, { id: 'm-1', status: 'pending', upload_url: 'https://api.supabird.io/upload' });
    if (path === '/v1/media/m-1') return json(200, { id: 'm-1', status: 'ready' });
    return json(404, { error: 'not_found', message: 'Not found.' });
  };

  mock.fetch = async (url, init = {}) => {
    const isJson = typeof init.body === 'string';
    const answer = mock.handle({ method: init.method, url, headers: init.headers, body: isJson ? JSON.parse(init.body) : init.body });
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status, headers: answer.headers });
  };
  mock.writes = () => mock.log.filter((l) => l.method === 'POST');
  return mock;
}

module.exports = { createMock, KEY };
