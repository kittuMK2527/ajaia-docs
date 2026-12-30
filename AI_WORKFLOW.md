# AI workflow note

## Tools

- **Claude Code (Claude Opus)** as the main coding agent in the terminal: scaffolding, the API, the frontend, tests and docs.
- **Claude Code's built-in browser** to drive the running app: signing in, typing, sharing, switching users, importing files, and reading the DOM and console.

## Where AI clearly sped things up

- **Scaffolding the whole slice in one pass:** schema, REST routes, access helper, Quill wiring and share dialog. This would normally take most of a morning.
- **The test suite.** Five API tests that cover the core promises: formatting round-trip, viewer/editor/outsider access, stale-save 409, validation and import, and the demo seed.
- **Library lookups without leaving the editor:** the `node:sqlite` API, mammoth's `convertToHtml({ buffer })`, and Quill 2's `clipboard.convert({ html })` for turning imported HTML into a Delta.

## What I changed or rejected

- **Rejected extra dependencies the usual way would add.** Multer for uploads became a raw body with a filename header. better-sqlite3 (a native build) became the built-in `node:sqlite`. A React + Vite build became one static page. Fewer moving parts to deploy and review.
- **Fixed a layout bug the first draft shipped.** The editor's `min-height` was set on Quill's outer container. The real editable area (`.ql-editor`) stayed one line tall, so clicking the empty page did nothing. The browser check found it (typed text never reached the editor). I moved the rule to `.ql-editor`.
- **Fixed a squeezed title.** With four header buttons, the title input shrank to "Q1 L" at laptop width. Changed it to a wrapping header with a minimum title width.
- **Fixed the test command.** `node --test test/` treated the folder as a single test file and failed. Changed it to `test/*.test.js`.
- **Kept access checks server-side.** Hiding buttons in the UI is not access control. Every route goes through one role check, and the tests hit the API directly as a viewer and as an outsider.
- **Added things the first pass skipped:** stale-save detection (409), a 404 rather than 403 for documents you can't see, escaping `.txt` imports, and storing Delta JSON instead of raw HTML.

- **Ran an AI security review and verified each finding before fixing it.** All three findings held up:
  - **Markdown:** a crafted 40 KB `.md` file blocked the server for 12.5 s. I measured this myself.
  - **.docx:** a small file can inflate to gigabytes when converted (a zip bomb).
  - **Content:** an editor could save a video embed (an iframe) or a `null` op that breaks loading for everyone.

  Fixes: conversion runs in a worker thread with a time and memory cap; the server accepts only text plus the editor's own formats; Quill is limited to the same formats. Each fix has a test that failed first.
- **Fixed a crash that appeared only in deployment.** Render ran Node 22.14 and every query failed with "statement has been finalized". On that version, the garbage collector could free the SQLite connection object while its prepared statements were still in use. I read the Render logs, kept a reference to the connection, and pinned a newer Node 22.

## How I verified it

- **Correctness:** `npm test` (7 passing). They exercise the HTTP API end to end, including permission failures, not just happy paths.
- **UX:** clicked through the real flow in a browser. Create → type bold text and a list → autosave status → refresh → share with Bob as viewer → switch to Bob → read-only banner, no toolbar → import a Markdown file with headings, bold, italics and both list types. Screenshots are in `screenshots/`.
- **Reliability:** checked the browser console for errors. The only one was the expected 401 before sign-in. Also checked that bad input (empty title, HTML string as content, `.pdf` upload, no session) returns the right 4xx with a readable message.
