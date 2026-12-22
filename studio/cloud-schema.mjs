// FFmpeg rounds a selected time range to whole video frames. A cut therefore
// has both the original selection and its own measured playback duration.
export async function ensureCloudCutDuration(pool) {
  await pool.query(`
    DO $migration$
    DECLARE legacy_constraint text;
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'creator_studio.slices'::regclass
          AND conname = 'slices_duration_positive'
      ) THEN
        ALTER TABLE creator_studio.slices
          ADD CONSTRAINT slices_duration_positive CHECK (duration_ms > 0);
      END IF;
      FOR legacy_constraint IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'creator_studio.slices'::regclass AND contype = 'c'
          AND regexp_replace(pg_get_expr(conbin, conrelid), '[[:space:]()]', '', 'g')
              = 'duration_ms=end_ms-start_ms'
      LOOP
        EXECUTE format('ALTER TABLE creator_studio.slices DROP CONSTRAINT %I', legacy_constraint);
      END LOOP;
    END
    $migration$;
  `);
}
