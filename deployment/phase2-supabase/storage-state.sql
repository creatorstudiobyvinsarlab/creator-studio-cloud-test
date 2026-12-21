BEGIN;

-- FFmpeg rounds durations to frame boundaries. The reported clip length can
-- differ slightly from the requested trim range, as in the local store.
DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT conname FROM pg_constraint
    WHERE conrelid='creator_studio.slices'::regclass AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%duration_ms = (end_ms - start_ms)%'
  LOOP
    EXECUTE format('ALTER TABLE creator_studio.slices DROP CONSTRAINT %I', item.conname);
  END LOOP;
END $$;

ALTER TABLE creator_studio.slices DROP CONSTRAINT IF EXISTS slices_duration_positive;
ALTER TABLE creator_studio.slices ADD CONSTRAINT slices_duration_positive CHECK (duration_ms > 0);
ALTER TABLE creator_studio.render_jobs ADD COLUMN IF NOT EXISTS lease_expires timestamptz;

CREATE TABLE IF NOT EXISTS creator_studio.stored_objects (
  bucket text NOT NULL CHECK (bucket IN ('source-media','processed-media','audio','exports')),
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  bytes bigint NOT NULL CHECK (bytes > 0 AND bytes <= 50000000),
  content_type text NOT NULL,
  state text NOT NULL CHECK (state IN ('pending','ready','deleting')),
  available_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bucket,owner_id,project_id,asset_id)
);
CREATE INDEX IF NOT EXISTS stored_objects_project ON creator_studio.stored_objects(project_id);
CREATE INDEX IF NOT EXISTS stored_objects_cleanup ON creator_studio.stored_objects(available_at) WHERE state <> 'ready';
ALTER TABLE creator_studio.stored_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON creator_studio.stored_objects FROM PUBLIC,anon,authenticated;

COMMIT;
