# VinSar Lab — Creator Studio

**Turn your clips into finished videos, right in your browser.**

Creator Studio is a browser-based video editing application by VinSar Lab, designed for content creators who want to turn footage, images, narration and music into publishable videos without switching between multiple tools. It brings project management, media preparation, AI narration, editing and MP4 export into one workspace.

Built with Node.js, vanilla JavaScript and FFmpeg, the application supports local development with SQLite and cloud deployment with PostgreSQL and Supabase Storage.

[Features](#features) · [Getting started](#getting-started) · [Architecture](#architecture) · [Deployment](#production-deployment) · [Testing](#testing)

## Features

| Feature | What you can do |
| --- | --- |
| Project dashboard | Create, search, filter, rename, duplicate and delete projects; resume recent edits. |
| Flexible formats | Create vertical Shorts and Reels (9:16) or landscape videos (16:9). |
| Media library | Import MP4 video, JPEG/PNG images, and WAV/MP3/M4A audio. |
| Video editing | Trim clips, arrange the sequence, manage media and preview the assembly. |
| AI narration | Generate speech from a script using Google Gemini, with voice and language choices; OpenAI narration is an alternative in local mode. |
| Audio and music | Import recorded narration, trim audio and choose a background music track with volume control. |
| MP4 export | Render and download videos, with export status and history. |
| Account workspaces | Sign in with Google and access your own saved projects. |
| Responsive interface | Use the project dashboard and editing workspace with light and dark themes. |
| Durable render queue | Save export jobs, bound processing resources and recover queued jobs after a restart. |

### Output formats

| Project type | Aspect ratio | Resolution | Frame rate | Video codec |
| --- | --- | --- | --- | --- |
| Shorts & Reels | 9:16 | 1080 × 1920 | 30 fps | H.264 in MP4 |
| Landscape / long videos | 16:9 | 1920 × 1080 | 30 fps | H.264 in MP4 |

AI voice generation requires valid provider credentials and is subject to provider availability, quota and billing. Importing your own audio does not require an AI provider key. Local media imports are limited to 250 MiB per file; cloud mode limits video/image uploads and exports to 50 MB and audio to 10 MB. Supported containers and codecs are validated on the server.

## How it works

1. **Sign in** using your Google account.
2. **Create a project** and select a vertical or landscape format.
3. **Import media** from your device and prepare the clips you want to use.
4. **Add narration** by uploading audio or generating a voiceover from a script.
5. **Assemble your video** by arranging and trimming clips, choosing music and previewing the result.
6. **Render and download** your finished MP4. Revisit export history when needed.

## Technology stack

| Layer | Technology |
| --- | --- |
| Frontend | Server-rendered HTML, CSS, vanilla browser JavaScript |
| Backend | Node.js 24+ with the built-in `node:http` server and ECMAScript modules |
| Local persistence | Built-in Node.js SQLite and local media files |
| Cloud persistence | PostgreSQL (`pg`) and Supabase object storage |
| Media processing | FFmpeg and FFprobe |
| Authentication | Google OAuth 2.0 |
| AI narration | Google Gemini TTS; OpenAI TTS in local mode |
| Testing | Node.js test runner, integration and deployment probes |
| Deployment | Docker with Node.js and FFmpeg |

## Architecture

```mermaid
flowchart TD
    U[Creator in browser] --> S[Node.js HTTP server]
    S --> A[Google OAuth and sessions]
    S --> P[Project and media services]
    P --> V[AI narration provider]
    P --> Q[Durable render queue]
    Q --> F[FFmpeg and FFprobe]
    P --> L[Local: SQLite and media files]
    P --> C[Cloud: PostgreSQL and Supabase Storage]
    Q --> L
    Q --> C
    F --> E[MP4 export]
    E --> U
```

The browser handles editing interactions while server-side modules manage authentication, persistence, media validation, AI requests and rendering. Local and cloud storage modes are alternatives, not simultaneous storage requirements. Provider credentials remain on the server.

## Getting started

### Prerequisites

- Node.js **24 or newer**, with built-in SQLite support, and npm.
- FFmpeg and FFprobe installed and accessible on `PATH`, or supplied to the Windows launcher.
- Google OAuth **Web application** credentials for sign-in.
- Optional: a Gemini or OpenAI API key for narration (OpenAI is supported locally).

Verify the installation:

```powershell
node --version
npm --version
ffmpeg -version
ffprobe -version
```

### 1. Install dependencies

Open a terminal in the project root (the folder containing `package.json`) and run:

```powershell
npm ci
```

There is no frontend build step or `npm run build` command. The server serves the checked-in browser assets directly.

### 2. Configure Google sign-in

Create or use a Google OAuth Web application client and register this exact authorized redirect URI for the default local configuration:

```text
http://127.0.0.1:3210/auth/google/callback
```

Download the OAuth credentials JSON and store it **outside the repository**, or configure `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in your process environment. See [AUTHENTICATION.md](AUTHENTICATION.md) for further guidance.

### 3. Start Creator Studio on Windows

Run the provided PowerShell launcher, replacing the example paths with your own:

```powershell
./Start-CreatorStudio.ps1 `
  -FFmpegBin 'C:\path\to\ffmpeg\bin' `
  -GoogleCredentialsPath 'C:\path\outside\repo\client_secret.json'
```

Add `-Gemini` to prompt securely for a Gemini API key, or use `-NodePath` if Node.js is installed in a custom location.

Alternatively, with Node.js, FFmpeg and the required environment variables already configured:

```powershell
node studio/server.mjs
```

Open **http://127.0.0.1:3210** (or the URL printed by the launcher) and select **Sign in with Google**.

### Configuration

Set environment variables through your shell or hosting platform's secret manager. The server does not automatically load a `.env` file.

| Variable | Purpose | Default / requirement |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID | Required for sign-in |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret | Required for sign-in |
| `GEMINI_API_KEY` | Gemini text-to-speech | Optional |
| `OPENAI_API_KEY` | Local OpenAI TTS fallback when Gemini is not configured | Optional, local only |
| `PORT` / `STUDIO_PORT` | HTTP listening port (`PORT` takes precedence) | `3210` locally |
| `STUDIO_DATA_DIR` | Local account, project and media data directory | `.studio-data/` |
| `NODE_ENV` | Runtime environment | `production` for production deployment |
| `STUDIO_STORAGE_MODE` | Cloud persistence mode | `cloud` in production; otherwise local |
| `STUDIO_PUBLIC_ORIGIN` | Public HTTPS origin, without path or query | Required in production |
| `SUPABASE_DB_URL` | PostgreSQL connection string | Required in cloud mode |
| `SUPABASE_DB_CA` | Database TLS CA certificate, if needed | Deployment-specific |
| `SUPABASE_URL` | Supabase project HTTPS URL | Required in cloud mode |
| `SUPABASE_SECRET_KEY` | Server-only Supabase secret key | Required in cloud mode |

## Repository structure

```text
VinSar Lab/
├── studio/
│   ├── server.mjs                  # HTTP routing and job coordination
│   ├── accounts.mjs                # Local accounts and sessions
│   ├── google-auth.mjs             # Google OAuth flow
│   ├── project-store.mjs           # Local SQLite persistence
│   ├── postgres-project-store.mjs  # Cloud project and job persistence
│   ├── postgres-connection.mjs     # PostgreSQL connection
│   ├── supabase-storage.mjs        # Cloud media storage
│   ├── media.mjs                   # Import, trim and render operations
│   ├── media-limits.mjs            # Processing and resource limits
│   ├── voice.mjs                   # AI voice generation
│   ├── *-view.mjs                  # Server-rendered pages
│   ├── *-client.js                 # Browser behavior
│   └── *.css                       # Responsive styling and themes
├── scripts/                       # Regression and integration tests
├── deployment/                    # Cloud setup, schema, Dockerfiles and probes
├── Start-CreatorStudio.ps1          # Windows launcher
├── AUTHENTICATION.md               # Authentication and deployment notes
├── AGENTS.md                       # Developer and coding-agent guidance
├── EVIDENCE_PACK.md                # Build with Codex challenge evidence
├── package.json                    # Dependencies and Node version
├── package-lock.json                # Locked dependency versions
└── README.md                       # Project documentation
```

## Rendering reliability

Exports are queued durably rather than relying on a single browser request to finish the render. The application stores the render inputs and resumes queued work after a restart, allowing one retry for an interrupted render. Each project can have one pending export, and each account can have up to eight pending exports.

The following server-side limits help control processing and disk usage. Values must be positive integers.

| Environment variable | Default | Purpose |
| --- | ---: | --- |
| `STUDIO_FFMPEG_CONCURRENCY` | 1 | Concurrent encoding operations |
| `STUDIO_RENDER_SECONDS` | 600 | Maximum running export duration in seconds, including processor waiting time |
| `STUDIO_RENDER_MIB` | 1024 | Temporary and output media budget per export (MiB) |
| `STUDIO_USER_MEDIA_MIB` | 2048 | Per-account media budget (MiB) |
| `STUDIO_FREE_DISK_MIB` | 512 | Reserved free disk space (MiB) |

These controls are not a guarantee of unlimited concurrent users or horizontal scaling. Deploy with appropriate CPU, memory, storage and workload monitoring. Run only one local Studio server per data directory.

## Production deployment

Production requires cloud mode, a public HTTPS origin, Google OAuth and a configured Supabase database and object store.

1. Provision PostgreSQL and the private Supabase Storage buckets `source-media`, `processed-media`, `audio` and `exports`. Review the database scripts in [`deployment/phase2-supabase/`](deployment/phase2-supabase/) and apply the required schema and storage configuration to the intended environment.
2. Configure all required cloud and OAuth environment variables using the hosting platform's secret manager.
3. Register the production OAuth callback, `https://your-domain.example/auth/google/callback`, using your actual public origin.
4. Build the production image from the root of a clean source checkout, excluding local credentials and generated data from the Docker build context:

   ```powershell
   docker build -f deployment/phase5-app/Dockerfile -t creator-studio .
   ```

5. Deploy the image to a hosting service that provides HTTPS and secure environment configuration. The Dockerfile sets port `10000`, cloud mode and the production environment, and starts `node studio/server.mjs`.
6. Check the production `/health` endpoint and verify sign-in, project persistence, media import and export with test data before opening the service to users.

The deployment directory also includes separate probes for FFmpeg, Supabase, Gemini and Google OAuth. For existing installations, back up data and preserve the current service origin, database and storage configuration before upgrading. See [AUTHENTICATION.md](AUTHENTICATION.md).

## Testing

From the repository root, run the local regression suite with Node.js, FFmpeg and FFprobe available:

```powershell
node --test scripts/test-accounts.mjs scripts/test-render-queue.mjs
```

Additional tests and probes are available for cloud persistence, PostgreSQL, Supabase Storage, Google OAuth, Gemini narration and the media pipeline. Consult the scripts and their prerequisites before running tests against a live service.

For changes to JavaScript, run `node --check <changed-file>` and manually verify affected browser workflows, including responsive layouts, light/dark themes and error handling. There is no `npm test` script; tests are invoked directly through Node.js.

## Security and privacy

- Google OAuth and project ownership checks protect account-specific workspaces.
- Media input validation, storage budgets and bounded FFmpeg processing help limit resource misuse.
- API keys, database connection strings, OAuth credentials and other secrets must remain server-side.
- Do not commit `.env` files, credentials, `.studio-data/`, local databases, `output/` or `node_modules/`.
- Back up persistent data before migrations and review changes for secrets before publishing the repository.
- Only import media, music and scripts that you have permission to use.

## Development and Codex

Creator Studio was developed with assistance from OpenAI Codex. The repository includes the following resources for maintaining the application and documenting its development lifecycle:

- [AGENTS.md](AGENTS.md): project conventions, setup, tests and security rules for future development.
- [EVIDENCE_PACK.md](EVIDENCE_PACK.md): evidence for the Build with Codex challenge.
- [AUTHENTICATION.md](AUTHENTICATION.md): operational notes for authentication and rendering.

Contributors should follow the existing module boundaries, keep provider credentials on the server, add regression tests for changed behavior and update the relevant documentation.

## License

No software license is declared in this repository. Public source access alone does not grant permission to reuse, redistribute or modify the software. Review the licensing terms of bundled assets and third-party dependencies separately before distribution.

---

**VinSar Lab · Creator Studio**

From footage to final cut, in one creative workspace.
