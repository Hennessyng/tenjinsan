CREATE TABLE knowledge_history (
  id TEXT PRIMARY KEY NOT NULL,
  setup_id TEXT NOT NULL REFERENCES setup_revisions(id),
  revision INTEGER NOT NULL CHECK(revision > 0),
  record_json TEXT NOT NULL,
  UNIQUE(setup_id, revision)
);
--> statement-breakpoint
CREATE TRIGGER knowledge_history_immutable BEFORE UPDATE ON knowledge_history
BEGIN SELECT RAISE(ABORT, 'immutable knowledge history'); END;
--> statement-breakpoint
CREATE TRIGGER knowledge_history_retained BEFORE DELETE ON knowledge_history
BEGIN SELECT RAISE(ABORT, 'delete through library maintenance'); END;
