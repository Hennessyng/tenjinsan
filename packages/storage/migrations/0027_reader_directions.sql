CREATE TABLE reader_directions (
  setup_id TEXT NOT NULL REFERENCES setup_revisions(id),
  scope TEXT NOT NULL,
  revision INTEGER NOT NULL,
  decision TEXT NOT NULL,
  choice TEXT NOT NULL,
  PRIMARY KEY(setup_id, scope, revision)
);
