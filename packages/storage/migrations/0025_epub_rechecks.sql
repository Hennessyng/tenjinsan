CREATE TABLE epub_rechecks (
  normalization_id TEXT PRIMARY KEY NOT NULL REFERENCES normalization_revisions(id),
  spine_hash TEXT NOT NULL CHECK(length(spine_hash)=64),
  text_hash TEXT NOT NULL CHECK(length(text_hash)=64)
);
--> statement-breakpoint
CREATE TRIGGER epub_rechecks_no_update BEFORE UPDATE ON epub_rechecks
BEGIN SELECT RAISE(ABORT, 'immutable EPUB recheck'); END;
--> statement-breakpoint
CREATE TRIGGER epub_rechecks_no_delete BEFORE DELETE ON epub_rechecks
BEGIN SELECT RAISE(ABORT, 'immutable EPUB recheck'); END;
