CREATE TRIGGER reader_directions_immutable BEFORE UPDATE ON reader_directions
BEGIN SELECT RAISE(ABORT, 'immutable reader direction'); END;
--> statement-breakpoint
CREATE TRIGGER reader_directions_retained BEFORE DELETE ON reader_directions
BEGIN SELECT RAISE(ABORT, 'delete through library maintenance'); END;
--> statement-breakpoint
CREATE TRIGGER reader_directions_unique BEFORE INSERT ON reader_directions
WHEN EXISTS (SELECT 1 FROM reader_directions WHERE setup_id=NEW.setup_id AND scope=NEW.scope AND revision=NEW.revision)
BEGIN SELECT RAISE(IGNORE); END;
