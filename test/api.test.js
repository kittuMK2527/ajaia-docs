const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');

let server, base;
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

async function login(email) {
  const res = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return (path, opts = {}) => fetch(base + path, { ...opts, headers: { 'content-type': 'application/json', cookie, ...opts.headers } });
}

const delta = (text) => ({ ops: [{ insert: text, attributes: { bold: true } }, { insert: '\n', attributes: { header: 1 } }] });

test('owner creates, edits and reopens a document with formatting intact', async () => {
  const alice = await login('alice@ajaia.test');
  const created = await (await alice('/api/docs', { method: 'POST', body: JSON.stringify({ title: 'Plan' }) })).json();
  const saved = await alice(`/api/docs/${created.id}`, { method: 'PATCH', body: JSON.stringify({ title: 'Q1 Plan', content: delta('Goals') }) });
  assert.equal(saved.status, 200);
  const reopened = await (await alice(`/api/docs/${created.id}`)).json();
  assert.equal(reopened.title, 'Q1 Plan');
  assert.deepEqual(reopened.content, delta('Goals'));
  assert.equal(reopened.role, 'owner');
});

test('sharing: viewer can read but not edit, editor can edit, outsider cannot see it', async () => {
  const alice = await login('alice@ajaia.test');
  const bob = await login('bob@ajaia.test');
  const carol = await login('carol@ajaia.test');
  const doc = await (await alice('/api/docs', { method: 'POST', body: JSON.stringify({ title: 'Shared spec' }) })).json();

  assert.equal((await carol(`/api/docs/${doc.id}`)).status, 404);

  assert.equal((await alice(`/api/docs/${doc.id}/shares`, { method: 'POST', body: JSON.stringify({ email: 'bob@ajaia.test', role: 'viewer' }) })).status, 201);
  assert.equal((await bob(`/api/docs/${doc.id}`)).status, 200);
  assert.equal((await bob(`/api/docs/${doc.id}`, { method: 'PATCH', body: JSON.stringify({ title: 'hijack' }) })).status, 403);
  const lists = await (await bob('/api/docs')).json();
  assert.ok(lists.shared.some((d) => d.id === doc.id && d.role === 'viewer'));
  assert.ok(!lists.owned.some((d) => d.id === doc.id));

  await alice(`/api/docs/${doc.id}/shares`, { method: 'POST', body: JSON.stringify({ email: 'bob@ajaia.test', role: 'editor' }) });
  assert.equal((await bob(`/api/docs/${doc.id}`, { method: 'PATCH', body: JSON.stringify({ title: 'Edited by Bob' }) })).status, 200);
  assert.equal((await bob(`/api/docs/${doc.id}/shares`, { method: 'POST', body: JSON.stringify({ email: 'carol@ajaia.test' }) })).status, 403);
});

test('stale save is rejected with 409 instead of overwriting', async () => {
  const alice = await login('alice@ajaia.test');
  const doc = await (await alice('/api/docs', { method: 'POST', body: JSON.stringify({ title: 'Race' }) })).json();
  await alice(`/api/docs/${doc.id}`, { method: 'PATCH', body: JSON.stringify({ title: 'First', base_updated_at: doc.updated_at }) });
  const stale = await alice(`/api/docs/${doc.id}`, { method: 'PATCH', body: JSON.stringify({ title: 'Second', base_updated_at: doc.updated_at }) });
  assert.equal(stale.status, 409);
});

test('validation and import', async () => {
  const alice = await login('alice@ajaia.test');
  assert.equal((await alice('/api/docs', { method: 'POST', body: JSON.stringify({ title: '   ' }) })).status, 400);
  assert.equal((await alice('/api/docs', { method: 'POST', body: JSON.stringify({ content: '<b>x</b>' }) })).status, 400);
  assert.equal((await fetch(`${base}/api/docs`)).status, 401);

  const md = await alice('/api/import', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-filename': 'notes.md' }, body: '# Title\n\n- **one**' });
  const body = await md.json();
  assert.equal(body.title, 'notes');
  assert.match(body.html, /<h1>Title<\/h1>/);
  assert.match(body.html, /<strong>one<\/strong>/);

  const txt = await (await alice('/api/import', { method: 'POST', headers: { 'content-type': 'text/plain', 'x-filename': 'a.txt' }, body: '<script>x</script>' })).json();
  assert.ok(!txt.html.includes('<script>'));

  assert.equal((await alice('/api/import', { method: 'POST', headers: { 'content-type': 'application/pdf', 'x-filename': 'a.pdf' }, body: 'x' })).status, 415);
});

test('demo seed gives a fresh deployment owned and shared documents', async () => {
  const srv = createApp({ seed: true }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  const url = `http://localhost:${srv.address().port}`;
  const res = await fetch(`${url}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'carol@ajaia.test' }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const lists = await (await fetch(`${url}/api/docs`, { headers: { cookie } })).json();
  srv.close();
  assert.deepEqual(lists.shared.map((d) => [d.id, d.role]), [['demo-welcome', 'viewer']]);
});
