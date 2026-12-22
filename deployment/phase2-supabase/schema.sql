BEGIN;

-- Creator Studio's server owns these tables. Browser clients use the existing
-- authenticated application routes, not Supabase's public data API.
CREATE SCHEMA IF NOT EXISTS creator_studio;
REVOKE ALL ON SCHEMA creator_studio FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS creator_studio.users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (length(email) <= 254),
  verified_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS creator_studio.account_sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES creator_studio.users(id) ON DELETE CASCADE,
  expires_at bigint NOT NULL,
  last_seen bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS account_sessions_user ON creator_studio.account_sessions(user_id);

CREATE TABLE IF NOT EXISTS creator_studio.google_identities (
  subject text PRIMARY KEY,
  user_id uuid NOT NULL UNIQUE REFERENCES creator_studio.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  linked_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS creator_studio.projects (
  id uuid PRIMARY KEY,
  owner_user_id uuid NOT NULL REFERENCES creator_studio.users(id),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  aspect_ratio text NOT NULL CHECK (aspect_ratio IN ('9:16', '16:9')),
  project_type text CHECK (project_type IN ('short', 'long', 'custom')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);
CREATE INDEX IF NOT EXISTS projects_owner ON creator_studio.projects(owner_user_id);

CREATE TABLE IF NOT EXISTS creator_studio.media (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES creator_studio.projects(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('video', 'audio')),
  title text NOT NULL,
  content_type text NOT NULL,
  duration_ms bigint NOT NULL CHECK (duration_ms > 0),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  UNIQUE (project_id, id)
);
CREATE INDEX IF NOT EXISTS media_project ON creator_studio.media(project_id, seq);

CREATE TABLE IF NOT EXISTS creator_studio.slices (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES creator_studio.projects(id) ON DELETE CASCADE,
  source_id uuid NOT NULL,
  title text NOT NULL,
  start_ms bigint NOT NULL CHECK (start_ms >= 0),
  end_ms bigint NOT NULL CHECK (end_ms > start_ms),
  duration_ms bigint NOT NULL CONSTRAINT slices_duration_positive CHECK (duration_ms > 0),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  FOREIGN KEY (project_id, source_id) REFERENCES creator_studio.media(project_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS slices_project ON creator_studio.slices(project_id, seq);

CREATE TABLE IF NOT EXISTS creator_studio.assemblies (
  project_id uuid PRIMARY KEY REFERENCES creator_studio.projects(id) ON DELETE CASCADE,
  cut_ids jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(cut_ids) = 'array'),
  audio_ids jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(audio_ids) = 'array')
);

CREATE TABLE IF NOT EXISTS creator_studio.exports (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES creator_studio.projects(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('rendering', 'ready', 'failed')),
  failure text,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  UNIQUE (project_id, id)
);
CREATE INDEX IF NOT EXISTS exports_project ON creator_studio.exports(project_id, seq DESC);

CREATE TABLE IF NOT EXISTS creator_studio.render_jobs (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  export_id uuid NOT NULL UNIQUE,
  project_id uuid NOT NULL UNIQUE REFERENCES creator_studio.projects(id) ON DELETE CASCADE,
  snapshot jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  running boolean NOT NULL DEFAULT false,
  FOREIGN KEY (project_id, export_id) REFERENCES creator_studio.exports(project_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS creator_studio.narration_scripts (
  project_id uuid PRIMARY KEY REFERENCES creator_studio.projects(id) ON DELETE CASCADE,
  script text NOT NULL
);

CREATE TABLE IF NOT EXISTS creator_studio.voice_sources (
  media_id uuid PRIMARY KEY REFERENCES creator_studio.media(id) ON DELETE CASCADE,
  script text NOT NULL,
  voice text,
  language text
);

CREATE TABLE IF NOT EXISTS creator_studio.visual_options (
  media_id uuid PRIMARY KEY REFERENCES creator_studio.media(id) ON DELETE CASCADE,
  is_image boolean NOT NULL DEFAULT false,
  keep_sound boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS creator_studio.background_music (
  project_id uuid PRIMARY KEY REFERENCES creator_studio.projects(id) ON DELETE CASCADE,
  track text NOT NULL,
  volume integer NOT NULL CHECK (volume BETWEEN 0 AND 100)
);

-- Defence in depth. The application enforces owner checks before accessing
-- project records or storage. No public/anonymous data policies are installed.
DO $$
DECLARE table_name text;
BEGIN
  FOR table_name IN SELECT tablename FROM pg_tables WHERE schemaname = 'creator_studio' LOOP
    EXECUTE format('ALTER TABLE creator_studio.%I ENABLE ROW LEVEL SECURITY', table_name);
  END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA creator_studio FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA creator_studio FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA creator_studio REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA creator_studio REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;

COMMIT;
