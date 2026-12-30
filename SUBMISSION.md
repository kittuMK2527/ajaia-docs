# Submission: Ajaia Docs (Sai Manikanta Budige)

## Links

- **Live product:** see `LIVE_URL.txt`
- **Walkthrough video:** see `VIDEO_URL.txt`
- **Demo accounts (no password):** alice@ajaia.test, bob@ajaia.test, carol@ajaia.test. Pick one on the start screen; "Switch user" changes accounts.

## What's in this folder

| Path | What |
|---|---|
| `README.md` | Features, demo accounts, local setup, run, test and deploy |
| `ARCHITECTURE.md` | Architecture, priorities, tradeoffs, cuts, next steps |
| `AI_WORKFLOW.md` | AI tools used, what was changed or rejected, how it was verified |
| `SUBMISSION.md` | This file |
| `LIVE_URL.txt` | Deployed URL |
| `VIDEO_URL.txt` | Walkthrough video URL |
| `server.js`, `app.js`, `db.js`, `import-worker.js` | Backend: Express 5 API, access checks, SQLite schema and demo seed, sandboxed file conversion |
| `public/` | Frontend: `index.html`, `main.js` (Quill editor, sharing, import, export), `style.css` |
| `test/api.test.js` | 7 automated API tests (`npm test`) |
| `samples/` | Files to try the import with (`.md`, `.txt`, `.docx`) |
| `screenshots/` | Sign-in, editor, share dialog, read-only viewer, Markdown import |
| `render.yaml`, `package.json`, `package-lock.json` | Deployment blueprint and dependencies |

## Status

**Working end to end:**
- Create, rename, edit and delete documents, with autosave.
- Rich text: bold, italic, underline, H1–H3, bulleted and numbered lists.
- Import `.txt`, `.md` and `.docx` as new documents.
- Share as editor or viewer, change roles, remove access.
- Owned and shared documents listed separately; read-only mode for viewers.
- SQLite persistence; stale-save conflict detection.
- Markdown export.

**Partial or not done:**
- No real-time co-editing; concurrent saves are detected, not merged.
- Mocked sign-in.
- Data on the free deploy resets when the service restarts.
- Images and tables are not supported in import or editing.

**Next 2–4 hours:**
1. Yjs live co-editing with presence.
2. Postgres for durable data.
3. Version history with restore.
4. A Playwright end-to-end test of the sharing flow.
