# Architecture note

## Shape

```
public/ (static, no build step)        server (Express 5)                 SQLite (node:sqlite)
  index.html  Quill 2 from CDN   --->   app.js  REST API + access checks
                                        import-worker.js  .md/.docx conversion, capped  --->  users
  main.js     editor, lists,            db.js   schema + demo seed            documents (Delta JSON)
              share dialog, import      server.js  env + listen               shares (doc, user, role)
```

One process serves the static frontend and the JSON API. No build step, three runtime dependencies (express, mammoth, marked).

## What I prioritized

1. **A coherent editing loop first.** Create, type, autosave, refresh, still there. This path is used most, so it got the most care: debounced autosave, a visible save status, Ctrl/Cmd+S, and a warning before leaving with unsaved changes.
2. **Access logic on the server, not just the UI.** One `access(req, need)` helper ranks roles (viewer < editor < owner) and every document route goes through it. The UI hides controls, but the API enforces the rules. The tests check this directly: a viewer's PATCH returns 403, and a stranger's GET returns 404.
3. **Formatting stored as structure, not HTML.** Documents are saved as Quill Delta JSON. That keeps formatting without storing raw HTML, so there is no stored-XSS surface. It also gives a clean path to export and to real-time sync later (Deltas are what OT/CRDT layers work with).
4. **Not losing work silently.** Each save sends the `updated_at` it started from. If someone else saved in between, the server returns 409 and the user is told to reload. This is last-writer-detect, not merge, which is the right size for this timebox.

## Decisions and tradeoffs

| Decision | Why | Cost |
|---|---|---|
| Quill 2 via CDN, vanilla JS | Mature editor, no bundler, fast to ship and review | The CDN must be reachable; no component framework |
| `node:sqlite` (built into Node 22) | Real SQL and foreign keys with zero native-module installs | Marked experimental in Node 22; single-node only |
| Mocked auth: seeded users + HMAC-signed cookie | The brief allows it; reviewers can switch users in one click | No passwords, no real identity. Not for production |
| Import is a raw body + `X-Filename` header | No multipart dependency; files are small (2 MB cap) | One file per request |
| Import converts to HTML on the server, then to a Delta in the browser | mammoth/marked live on the server; Quill's clipboard keeps only formats it supports | Formats Quill doesn't support (tables, images) are dropped |
| 404 for docs you can't see | Doesn't reveal that a document exists | Slightly less helpful error for a mistyped link |

## Deliberately cut

- **Real-time co-editing.** The biggest cut. It needs a sync layer (Yjs or OT plus websockets) and presence. I chose a solid single-editor flow with conflict detection over a shaky live one.
- Real authentication, invite-by-email for unknown users, link sharing.
- Comments, suggestions, version history, images and tables.
- Durable storage on the free deployment (see README "Deploy").

## Next 2–4 hours

1. Yjs + y-quill over a websocket for live co-editing and presence. This replaces the 409 conflict check.
2. Postgres (e.g. Supabase free tier) instead of SQLite, so data survives redeploys.
3. A version-history table: a snapshot on each save, with a restore button.
4. A browser end-to-end test (Playwright) for share → switch user → read-only.
