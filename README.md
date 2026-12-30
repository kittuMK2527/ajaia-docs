# Ajaia Docs

A lightweight collaborative document editor: create, format, import and share documents, with a small Node + SQLite backend.

**Live:** https://ajaia-docs-6wt1.onrender.com · **Walkthrough video:** https://drive.google.com/file/d/1LdpD2yAYSp3oY7YIAkBAD4fbohJHI_S4/view?usp=sharing

## Demo accounts (no password)

| User | Email | What they see on a fresh deploy |
|---|---|---|
| Alice Rao | alice@ajaia.test | Owns "Welcome to Ajaia Docs" (shared with Bob as editor, Carol as viewer); sees "Bob's sprint notes" as a viewer |
| Bob Mehta | bob@ajaia.test | Can edit Alice's welcome doc; owns "Bob's sprint notes" |
| Carol Iyer | carol@ajaia.test | Read-only view of Alice's welcome doc |

Sign-in is mocked on purpose: pick a user on the start screen, and use "Switch user" to test sharing from the other side.

## What works

- **Documents:** create, rename (click the title), edit, delete. Autosave about 0.8 s after you stop typing; Ctrl/Cmd+S saves at once. Reopening the doc after a refresh shows the same content and formatting.
- **Rich text (Quill 2):** bold, italic, underline, headings H1–H3, bulleted and numbered lists, links.
- **File import:** `.txt`, `.md` and `.docx` up to 2 MB become a new editable document. Markdown headings, lists and emphasis are kept; `.docx` goes through mammoth. Other types are rejected with a clear message (HTTP 415). Conversion runs in a worker thread with a 4 s and 96 MB cap, so a hostile file (pathological Markdown, a .docx zip bomb) gets a 422 instead of freezing the server. mammoth keeps Word *styles* (Heading 1, List Paragraph), so a .docx with manually formatted headings imports as bold text, and underline is not carried over.
- **Sharing:** the owner shares with another user as **editor** or **viewer**, changes the role, or removes access. The sidebar separates "My documents" from "Shared with me". A viewer sees a read-only editor and a banner. Users without access get a 404, so the app doesn't reveal that the doc exists.
- **Persistence:** SQLite (`node:sqlite`, built into Node 22). Content is stored as Quill Delta JSON.
- **Safety:** document content is checked on the server (text plus the editor's own formats only, no embeds). A save made from a stale copy is rejected with 409 rather than overwriting someone else's change. Titles and content are validated. Requests have size limits. Errors come back as JSON with a readable message.
- **Stretch:** export the current document to Markdown.

## Run locally

Requires Node 22.13 or newer.

```bash
npm install
npm start          # http://localhost:3000
npm test           # 7 API tests (node:test, no extra deps)
```

Environment variables (all optional):

| Var | Default | Purpose |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `DB_FILE` | `./data.sqlite` | SQLite file |
| `SESSION_SECRET` | random per start | Signs the session cookie. Set it so sign-ins survive restarts |
| `SEED_DEMO` | `true` | Seeds the demo documents when the database is empty |

Sample import files: `samples/meeting-notes.md`, `samples/checklist.txt` and `samples/project-brief.docx`.

## Deploy

`render.yaml` is a Render Blueprint (free web service). Connect the repo, click Deploy, done. Note: on Render's free plan the disk is ephemeral. Documents are kept across refreshes and normal use, but reset when the service restarts or redeploys; the demo data then seeds again. For durable storage, attach a disk and point `DB_FILE` at it, or swap the database for Postgres (see ARCHITECTURE.md).

## Docs

- `ARCHITECTURE.md`: what I built, what I cut, and why
- `AI_WORKFLOW.md`: how AI tools were used and checked
- `SUBMISSION.md`: exactly what is included
