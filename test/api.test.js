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

test('import survives hostile files: slow markdown and a docx bomb are refused, server keeps serving', async () => {
  const alice = await login('alice@ajaia.test');
  const t = Date.now();
  const slow = await alice('/api/import', { method: 'POST', headers: { 'content-type': 'text/markdown', 'x-filename': 'slow.md' }, body: '**a '.repeat(10000) });
  assert.equal(slow.status, 422);
  assert.ok(Date.now() - t < 8000, 'conversion is cut off quickly');

  const JSZip = require('jszip');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${'<w:p><w:r><w:t>a</w:t></w:r></w:p>'.repeat(1500000)}</w:body></w:document>`);
  const bomb = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
  const res = await alice('/api/import', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-filename': 'bomb.docx' }, body: bomb });
  assert.ok([413, 422].includes(res.status), `bomb rejected, got ${res.status}`);
  assert.equal((await alice('/api/docs')).status, 200);
});

test('editors cannot store malformed or embed content', async () => {
  const alice = await login('alice@ajaia.test');
  const doc = await (await alice('/api/docs', { method: 'POST', body: JSON.stringify({ title: 'X' }) })).json();
  const patch = (content) => alice(`/api/docs/${doc.id}`, { method: 'PATCH', body: JSON.stringify({ content }) });
  assert.equal((await patch({ ops: [null] })).status, 400);
  assert.equal((await patch({ ops: [{ insert: { video: 'https://attacker.example' } }] })).status, 400);
  assert.equal((await patch({ ops: [{ insert: 'hi', attributes: { script: 'x' } }, { insert: '\n' }] })).status, 400);
  assert.equal((await patch({ ops: [{ insert: 'ok', attributes: { bold: true, link: 'https://ajaia.ai' } }, { insert: '\n', attributes: { list: 'bullet' } }] })).status, 200);
});
