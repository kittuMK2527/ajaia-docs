const path = require('node:path');
const crypto = require('node:crypto');
const { Worker } = require('node:worker_threads');
const express = require('express');
const { openDb, seedDemoDocs } = require('./db');

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const IMPORT_TYPES = ['.txt', '.md', '.docx'];
const IMPORT_TIMEOUT_MS = 4000;
const ALLOWED_FORMATS = { bold: 'boolean', italic: 'boolean', underline: 'boolean', link: 'string', header: 'number', list: 'string' };

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function validTitle(t) {
  if (typeof t !== 'string' || !t.trim()) throw new HttpError(400, 'Title is required');
  if (t.trim().length > 200) throw new HttpError(400, 'Title must be 200 characters or fewer');
  return t.trim();
}

function validContent(c) {
  // Quill Delta: { ops: [...] }. Stored as JSON text; rendered only through Quill, never as raw HTML.
  if (!c || typeof c !== 'object' || !Array.isArray(c.ops)) throw new HttpError(400, 'Content must be a Quill delta ({ ops: [] })');
  // Text inserts with the editor's own formats only: no embeds (iframes, images) and no ops that would break loading for others.
  for (const op of c.ops) {
    if (!op || typeof op !== 'object' || typeof op.insert !== 'string' || Object.keys(op).some((k) => k !== 'insert' && k !== 'attributes')) {
      throw new HttpError(400, 'Content may only contain text');
    }
    for (const [k, v] of Object.entries(op.attributes || {})) {
      if (typeof v !== ALLOWED_FORMATS[k]) throw new HttpError(400, `Unsupported format: ${k}`);
    }
  }
  return JSON.stringify({ ops: c.ops });
}

// Converts .md/.docx in a worker with a time and heap cap: marked can take seconds on crafted input and a small .docx can inflate to gigabytes.
function convertInWorker(ext, buf) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'import-worker.js'), { workerData: { ext, buf }, resourceLimits: { maxOldGenerationSizeMb: 96 } });
    const done = (fn) => (arg) => { clearTimeout(timer); worker.terminate(); fn(arg); };
    const timer = setTimeout(done(() => reject(new HttpError(422, 'This file is too complex to import'))), IMPORT_TIMEOUT_MS);
    worker.once('message', done((m) => (m.error ? reject(new HttpError(400, `Could not read this ${ext} file`)) : resolve(m.html))));
    worker.once('error', done(() => reject(new HttpError(422, 'This file is too large or complex to import'))));
  });
}

function createApp({ dbFile = ':memory:', secret = crypto.randomBytes(32).toString('hex'), seed = false } = {}) {
  const db = openDb(dbFile);
  if (seed) seedDemoDocs(db);
  const app = express();
  app.locals.db = db; // keeps the connection reachable: on older Node 22, a collected DatabaseSync finalizes every prepared statement
  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(path.join(__dirname, 'public')));

  // Mocked auth: a signed cookie holding the user id. Seeded users only; no passwords (stated in README).
  const sign = (v) => `${v}.${crypto.createHmac('sha256', secret).update(String(v)).digest('base64url')}`;
  const unsign = (s) => {
    const [v, mac] = String(s || '').split('.');
    if (!v || !mac) return null;
    const good = sign(v).split('.')[1];
    return mac.length === good.length && crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good)) ? v : null;
  };
  const cookie = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((p) => p.trim().split('=')).filter((p) => p.length === 2));

  const q = {
    userByEmail: db.prepare('SELECT id, email, name FROM users WHERE email = ?'),
    userById: db.prepare('SELECT id, email, name FROM users WHERE id = ?'),
    users: db.prepare('SELECT id, email, name FROM users ORDER BY name'),
    doc: db.prepare('SELECT * FROM documents WHERE id = ?'),
    role: db.prepare('SELECT role FROM shares WHERE doc_id = ? AND user_id = ?'),
    owned: db.prepare(`SELECT d.id, d.title, d.updated_at, 'owner' AS role, u.name AS owner_name
      FROM documents d JOIN users u ON u.id = d.owner_id WHERE d.owner_id = ? ORDER BY d.updated_at DESC`),
    shared: db.prepare(`SELECT d.id, d.title, d.updated_at, s.role, u.name AS owner_name
      FROM shares s JOIN documents d ON d.id = s.doc_id JOIN users u ON u.id = d.owner_id
      WHERE s.user_id = ? ORDER BY d.updated_at DESC`),
    sharesOf: db.prepare(`SELECT u.id AS user_id, u.email, u.name, s.role FROM shares s JOIN users u ON u.id = s.user_id
      WHERE s.doc_id = ? ORDER BY u.name`),
    insertDoc: db.prepare('INSERT INTO documents (id, owner_id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'),
    updateDoc: db.prepare('UPDATE documents SET title = ?, content = ?, updated_at = ? WHERE id = ?'),
    deleteDoc: db.prepare('DELETE FROM documents WHERE id = ?'),
    upsertShare: db.prepare(`INSERT INTO shares (doc_id, user_id, role) VALUES (?, ?, ?)
      ON CONFLICT (doc_id, user_id) DO UPDATE SET role = excluded.role`),
    deleteShare: db.prepare('DELETE FROM shares WHERE doc_id = ? AND user_id = ?'),
  };

  const auth = (req, _res, next) => {
    const id = unsign(decodeURIComponent(cookie(req).session || ''));
    req.user = id && q.userById.get(Number(id));
    if (!req.user) return next(new HttpError(401, 'Sign in first'));
    next();
  };

  // Loads the doc and the caller's access level: owner > editor > viewer. 404 (not 403) hides docs you cannot see.
  const access = (req, need) => {
    const doc = q.doc.get(req.params.id);
    if (!doc) throw new HttpError(404, 'Document not found');
    const role = doc.owner_id === req.user.id ? 'owner' : q.role.get(doc.id, req.user.id)?.role;
    if (!role) throw new HttpError(404, 'Document not found');
    const rank = { viewer: 1, editor: 2, owner: 3 };
    if (rank[role] < rank[need]) throw new HttpError(403, `You need ${need} access for this`);
    return { doc, role };
  };

  const present = (doc, role) => ({
    id: doc.id, title: doc.title, content: JSON.parse(doc.content), role,
    owner: q.userById.get(doc.owner_id), updated_at: doc.updated_at,
    shares: role === 'owner' ? q.sharesOf.all(doc.id) : undefined,
  });

  app.post('/api/login', (req, res) => {
    const user = q.userByEmail.get(String(req.body?.email || '').toLowerCase().trim());
    if (!user) throw new HttpError(400, 'Unknown user. Use one of the seeded accounts.');
    res.setHeader('Set-Cookie', `session=${encodeURIComponent(sign(user.id))}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`);
    res.json(user);
  });
  app.post('/api/logout', (_req, res) => {
    res.setHeader('Set-Cookie', 'session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    res.json({ ok: true });
  });
  app.get('/api/users', (_req, res) => res.json(q.users.all()));
  app.get('/api/me', auth, (req, res) => res.json(req.user));

  app.get('/api/docs', auth, (req, res) => res.json({ owned: q.owned.all(req.user.id), shared: q.shared.all(req.user.id) }));

  app.post('/api/docs', auth, (req, res) => {
    const title = validTitle(req.body?.title ?? 'Untitled document');
    const content = validContent(req.body?.content ?? { ops: [{ insert: '\n' }] });
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    q.insertDoc.run(id, req.user.id, title, content, now, now);
    res.status(201).json(present(q.doc.get(id), 'owner'));
  });

  app.get('/api/docs/:id', auth, (req, res) => {
    const { doc, role } = access(req, 'viewer');
    res.json(present(doc, role));
  });

  app.patch('/api/docs/:id', auth, (req, res) => {
    const { doc, role } = access(req, 'editor');
    // Optimistic concurrency: a stale client gets 409 instead of silently overwriting someone else's save.
    if (req.body?.base_updated_at && req.body.base_updated_at !== doc.updated_at) {
      throw new HttpError(409, 'This document changed since you opened it. Reload to get the latest version.');
    }
    const title = req.body?.title === undefined ? doc.title : validTitle(req.body.title);
    const content = req.body?.content === undefined ? doc.content : validContent(req.body.content);
    q.updateDoc.run(title, content, new Date().toISOString(), doc.id);
    res.json(present(q.doc.get(doc.id), role));
  });

  app.delete('/api/docs/:id', auth, (req, res) => {
    const { doc } = access(req, 'owner');
    q.deleteDoc.run(doc.id);
    res.status(204).end();
  });

  app.post('/api/docs/:id/shares', auth, (req, res) => {
    const { doc } = access(req, 'owner');
    const target = q.userByEmail.get(String(req.body?.email || '').toLowerCase().trim());
    if (!target) throw new HttpError(400, 'No user with that email');
    if (target.id === doc.owner_id) throw new HttpError(400, 'The owner already has full access');
    const role = req.body?.role || 'editor';
    if (!['viewer', 'editor'].includes(role)) throw new HttpError(400, 'Role must be viewer or editor');
    q.upsertShare.run(doc.id, target.id, role);
    res.status(201).json(q.sharesOf.all(doc.id));
  });

  app.delete('/api/docs/:id/shares/:userId', auth, (req, res) => {
    const { doc } = access(req, 'owner');
    q.deleteShare.run(doc.id, Number(req.params.userId));
    res.json(q.sharesOf.all(doc.id));
  });

  // File import: raw body + X-Filename header (no multipart dependency). Returns HTML the editor converts to a delta.
  app.post('/api/import', auth, express.raw({ type: '*/*', limit: MAX_IMPORT_BYTES }), async (req, res) => {
    const name = decodeURIComponent(String(req.headers['x-filename'] || ''));
    const ext = path.extname(name).toLowerCase();
    if (!IMPORT_TYPES.includes(ext)) throw new HttpError(415, `Unsupported file type. Use ${IMPORT_TYPES.join(', ')}`);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'The file is empty');
    const html = ext === '.txt'
      ? req.body.toString('utf8').split(/\r?\n/).map((l) => `<p>${escapeHtml(l) || '<br>'}</p>`).join('')
      : await convertInWorker(ext, req.body);
    res.json({ title: path.basename(name, ext).slice(0, 200) || 'Imported document', html });
  });

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));
  app.use((err, _req, res, _next) => {
    const status = err.status || (err.type === 'entity.too.large' ? 413 : err.type === 'entity.parse.failed' ? 400 : 500);
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 413 ? 'File or request too large (max 2 MB)' : status === 500 ? 'Something went wrong' : err.message });
  });
  return app;
}

module.exports = { createApp };
