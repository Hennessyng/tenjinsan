CREATE TABLE prose_indexes (
  setup_id TEXT PRIMARY KEY NOT NULL REFERENCES setup_revisions(id),
  identity TEXT NOT NULL,
  checksum TEXT NOT NULL,
  payload TEXT NOT NULL
);
