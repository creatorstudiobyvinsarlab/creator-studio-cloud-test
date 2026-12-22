# Creator Studio Google sign-in

## Local setup

Start the PowerShell launcher with -GoogleCredentialsPath pointing to the downloaded Google Web application OAuth JSON file. Alternatively, supply GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the service environment. Keep the JSON outside the repository. Open the URL printed at startup and choose **Sign in with Google**. The authorized redirect URI for the default local port is `http://127.0.0.1:3210/auth/google/callback`.

## Deployment

Production uses cloud storage mode with PostgreSQL and Supabase object storage. The deployment Dockerfile sets NODE_ENV=production and STUDIO_STORAGE_MODE=cloud. Keep STUDIO_PUBLIC_ORIGIN, SUPABASE_DB_URL, SUPABASE_URL, SUPABASE_SECRET_KEY and Google OAuth credentials in the existing service environment. SQLite and STUDIO_DATA_DIR are for local development. Preserve the existing production origin, redirect URI, database and service configuration. Redact query strings from access logs.

## Existing workspaces

Back up the data directory before deployment. Customers sign in again after upgrading. A returning Google identity opens its existing workspace. An unlinked legacy account requires operator-assisted identity verification before migration. Studio reserves its existing address and projects to prevent an unrelated Google identity from claiming it.

Run the authentication and ownership tests with `node --test scripts/test-accounts.mjs`. These tests use a temporary database and simulated Google responses.

## Render worker

Each local data directory supports one Studio server. Export submission stores the selected clips, trim ranges, narration and music in the project store (SQLite locally or PostgreSQL in cloud mode). Jobs run in submission order. One project can have one pending export and each account can have eight. After a restart, queued jobs resume automatically and an interrupted render gets one retry.

Configure these positive integer environment variables before starting Studio:

| Variable | Default | Scope |
| --- | ---: | --- |
| STUDIO_FFMPEG_CONCURRENCY | 1 | Maximum simultaneous FFmpeg and FFprobe processes combined, across media operations. One export job runs at a time. |
| STUDIO_RENDER_SECONDS | 600 | Time allowed for a running export, including time waiting for a media processor. |
| STUDIO_RENDER_MIB | 1024 | Maximum temporary and output media bytes budgeted per export, in MiB. |
| STUDIO_USER_MEDIA_MIB | 2048 | Per-account project file budget in MiB, including uploads, cuts, temporary files and exports. |
| STUDIO_FREE_DISK_MIB | 512 | Free space in MiB that Studio reserves when admitting media writes. |

Reservations account for concurrent work. Other software on the host can independently consume disk space. The limits apply to the Studio server and its media volume. For production validation, run the queue regression test with the deployment FFmpeg and FFprobe on PATH:

```powershell
node --test scripts/test-render-queue.mjs scripts/test-accounts.mjs
```
