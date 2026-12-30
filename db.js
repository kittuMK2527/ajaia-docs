const { DatabaseSync } = require('node:sqlite');

const SEED_USERS = [
  { email: 'alice@ajaia.test', name: 'Alice Rao' },
  { email: 'bob@ajaia.test', name: 'Bob Mehta' },
  { email: 'carol@ajaia.test', name: 'Carol Iyer' },
];

function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      owner_id INTEGER NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      content TEXT NOT NULL,            -- Quill Delta JSON, keeps formatting structure
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS shares (
      doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      role TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
      PRIMARY KEY (doc_id, user_id)
    );
  `);
  const insert = db.prepare('INSERT OR IGNORE INTO users (email, name) VALUES (?, ?)');
  for (const u of SEED_USERS) insert.run(u.email, u.name);
  return db;
}

// Demo content so a reviewer sees owned vs shared documents on first sign-in (also after a free-tier restart wipes disk).
function seedDemoDocs(db) {
  if (db.prepare('SELECT COUNT(*) AS n FROM documents').get().n) return;
  const id = (email) => db.prepare('SELECT id FROM users WHERE email = ?').get(email).id;
  const now = new Date().toISOString();
  const doc = (docId, owner, title, ops) => db.prepare('INSERT INTO documents VALUES (?, ?, ?, ?, ?, ?)').run(docId, id(owner), title, JSON.stringify({ ops }), now, now);
  const share = (docId, email, role) => db.prepare('INSERT INTO shares VALUES (?, ?, ?)').run(docId, id(email), role);
  doc('demo-welcome', 'alice@ajaia.test', 'Welcome to Ajaia Docs', [
    { insert: 'Welcome to Ajaia Docs' }, { insert: '\n', attributes: { header: 1 } },
    { insert: 'Alice owns this document and shared it with ' }, { insert: 'Bob as an editor', attributes: { bold: true } },
    { insert: ' and ' }, { insert: 'Carol as a viewer', attributes: { italic: true } }, { insert: '.\n' },
    { insert: 'Try it' }, { insert: '\n', attributes: { header: 2 } },
    { insert: 'Sign in as Bob and edit this text' }, { insert: '\n', attributes: { list: 'bullet' } },
    { insert: 'Sign in as Carol: the editor is read-only' }, { insert: '\n', attributes: { list: 'bullet' } },
    { insert: 'Import a .md, .txt or .docx file from the sidebar' }, { insert: '\n', attributes: { list: 'bullet' } },
  ]);
  share('demo-welcome', 'bob@ajaia.test', 'editor');
  share('demo-welcome', 'carol@ajaia.test', 'viewer');
  doc('demo-bob-notes', 'bob@ajaia.test', "Bob's sprint notes", [
    { insert: 'Sprint notes' }, { insert: '\n', attributes: { header: 2 } },
    { insert: 'Owned by Bob, shared with Alice as a viewer.' }, { insert: '\n' },
  ]);
  share('demo-bob-notes', 'alice@ajaia.test', 'viewer');
}

module.exports = { openDb, seedDemoDocs, SEED_USERS };
