# VinSar Lab Creator Studio: agent guide

## Project and architecture

This repository contains Creator Studio, a Node.js 24+ web application for creating short video projects, importing and trimming media, generating narration, and exporting MP4 files. The app uses the built-in `node:http` server in `studio/server.mjs`, server-rendered HTML views, and plain browser JavaScript and CSS. There is no frontend bundler or `npm run build` script.

Local development stores accounts, projects, and the durable render queue in SQLite under `.studio-data/`. Production requires cloud storage mode: PostgreSQL via `pg` and object storage through Supabase. Media work invokes FFmpeg and FFprobe. Google OAuth handles sign-in; voice generation can use Gemini or OpenAI according to the configured environment. Keep provider credentials on the server only.

## Layout

| Path | Purpose |
| --- | --- |
| `studio/server.mjs` | HTTP routes, application startup, rendering and media job coordination. |
| `studio/project-store.mjs`, `studio/accounts.mjs` | Local SQLite projects, accounts, sessions and jobs. |
| `studio/postgres-connection.mjs`, `studio/postgres-project-store.mjs`, `studio/supabase-storage.mjs` | Production cloud persistence. |
| `studio/media.mjs`, `studio/media-limits.mjs`, `studio/voice.mjs` | FFmpeg operations, limits and narration. |
| `studio/google-auth.mjs` | Google OAuth flow. |
| `studio/*-view.mjs`, `studio/*-client.js`, `studio/*.css` | Pages and browser behavior and styles. |
| `scripts/test-*.mjs` | Node test runner regression and integration tests; some require external services. |
| `deployment/phase*/` | Deployment Dockerfiles, schemas and service probes. |
| `Start-CreatorStudio.ps1`, `AUTHENTICATION.md` | Windows launcher and auth/deployment notes. |

## Setup and run (PowerShell, from repository root)

1. Install Node.js 24 or newer and FFmpeg with `ffmpeg` and `ffprobe` available on `PATH`. Confirm with `node --version`, `ffmpeg -version` and `ffprobe -version`.
2. Install locked dependencies: `npm ci`.
3. Supply Google Web application OAuth credentials outside this repository. Configure `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the process environment, or pass `-GoogleCredentialsPath` to the launcher. The default local redirect URI is `http://127.0.0.1:3210/auth/google/callback`; register it with Google. See `AUTHENTICATION.md`.
4. Start locally with `./Start-CreatorStudio.ps1 -FFmpegBin 'C:\path\to\ffmpeg\bin' -GoogleCredentialsPath 'C:\path\outside\repo\client_secret.json'`. The launcher accepts `-NodePath`; `-Gemini` prompts for a Gemini key when needed. Alternatively, with credentials and FFmpeg already in the environment, run `node studio/server.mjs`. Open the URL printed by the server (default port 3210).

There is **no build command** in `package.json`; the server serves the checked-in assets directly. `deployment/phase5-app/Dockerfile` runs `npm ci --omit=dev --ignore-scripts --no-audit --no-fund` and starts `node studio/server.mjs` in cloud mode. Production also requires `NODE_ENV=production`, `STUDIO_STORAGE_MODE=cloud`, HTTPS `STUDIO_PUBLIC_ORIGIN`, `SUPABASE_DB_URL`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, and Google OAuth credentials. Consult the deployment scripts and `AUTHENTICATION.md` before deploying.

## Tests and commit checks

Run the local regression tests from the root with `node --test scripts/test-accounts.mjs scripts/test-render-queue.mjs`. These tests include loopback HTTP requests and FFmpeg work; run them where local TCP connections are permitted. The cloud, Gemini, Supabase, PostgreSQL, and production Google tests in `scripts/` require their corresponding services or credentials and should be run when those areas change. There is no `npm test` script.

Before committing, run relevant tests, check changed JavaScript with `node --check <file>`, inspect `git diff --check` and `git diff`, and confirm `git status --short` contains only intended files. Check browser behavior manually for changes to views, client scripts, CSS, theme or responsive layout. Check media import, export, queue recovery and error paths when changing storage or rendering.

## Conventions and error handling

- Use ECMAScript modules (`.mjs`) on the server and the existing plain JavaScript/CSS patterns in the browser. Follow nearby indentation, names, and module boundaries; do not introduce a build system for a small UI change.
- Keep route handlers small enough to review; put storage, media and provider behavior in their corresponding modules. Preserve account ownership checks and bounded media operations.
- Validate untrusted input at HTTP and media boundaries. Escape user-derived HTML; avoid leaking secrets, provider response bodies, private paths or stack traces in public errors. Use `PublicError` for approved customer-facing messages and retain useful server-side diagnostics without credential values.
- Keep durable job state and resource reservations consistent on failure, timeout, cancellation and restart. Add focused regression tests for changes to these paths.

## Secrets, generated files and documentation

Never commit `.env` files, OAuth JSON credentials, API keys, tokens, private keys, database dumps, local `.studio-data/`, generated `output/`, or dependencies. Use environment variables and private paths for credentials. Do not print credentials in test output or logs. `.gitignore` prevents accidental additions of common local files, but always inspect staged changes with `git diff --cached --name-only` and scan the diff before a public push. If a secret was ever committed, remove it from the public history with a planned remediation and rotate it; adding an ignore rule alone does not erase history.

Update this file and the relevant documentation (especially `AUTHENTICATION.md` or deployment notes) when changing architecture, environment variables, commands, storage, authentication, render limits, or the test workflow.
