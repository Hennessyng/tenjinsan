# /// script
# requires-python = ">=3.9"
# dependencies = []
# ///
# Invoked only by ten31-status.ts inside the macOS sandbox.
import ctypes
import fcntl
import os
import sqlite3
import stat
import struct
import sys
from contextlib import closing
from pathlib import Path
from typing import Optional


def require(ok: bool) -> None:
    if not ok:
        raise SystemExit(1)


def idle(fd: int) -> None:
    """Darwin struct flock; query conflicts without requesting a write lock."""
    fmt = "qqihh"
    probe = struct.pack(fmt, 0, 0, 0, fcntl.F_WRLCK, os.SEEK_SET)
    lock = fcntl.fcntl(fd, fcntl.F_GETLK, probe)
    require(struct.unpack(fmt, lock)[3] == fcntl.F_UNLCK)


def require_sandbox() -> None:
    require(sys.argv == ["-c"] and sys.flags.isolated and sys.dont_write_bytecode)
    check = ctypes.CDLL(None).sandbox_check
    for action in (b"network-outbound", b"network-bind", b"file-write-data", b"file-write-create"):
        require(check(os.getpid(), action, 0) == 1)


def identity(path: Path) -> os.stat_result:
    require(path.is_absolute() and path.name == "studio.sqlite" and path.resolve(strict=True) == path)
    require(path.parent.name.startswith("status-control-") and str(path).startswith("/private/var/folders/"))
    directory = path.parent.stat()
    require(directory.st_uid == os.getuid() and directory.st_mode & 0o077 == 0)
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == os.getuid())
    require(info.st_mode & 0o077 == 0 and 512 <= info.st_size <= 2**31)
    for suffix in ("-wal", "-shm", "-journal"):
        try:
            os.lstat(str(path) + suffix)
        except FileNotFoundError:
            continue
        raise SystemExit(1)
    return info


def permit(action: int, table: Optional[str], column: Optional[str],
           database: Optional[str], via: Optional[str]) -> int:
    if via is not None:
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_SELECT:
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_FUNCTION and column in {"json_extract", "json_type", "json_array_length", "count", "typeof", "length", "json_valid"}:
        return sqlite3.SQLITE_OK
    columns = {
        "subscription_sessions": {"installation_id", "provider", "record_json"},
        "subscription_connections": {"installation_id", "provider", "revision"},
        "installations": {"id", ""}, "maintenance_gate": {"phase", ""},
        "maintenance_instances": {""}, "maintenance_requests": {""},
        "json_each": {"key", "type", "fullkey"},
    }
    if action == sqlite3.SQLITE_READ and database in ("main", None) and column in columns.get(table or "", set()):
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


EXPECTED = {
    "installations": ("id", "owner_id"),
    "maintenance_gate": ("id", "phase", "token"),
    "maintenance_instances": ("id", "role"),
    "maintenance_requests": ("token",),
    "subscription_sessions": ("installation_id", "provider", "record_json"),
    "subscription_connections": ("installation_id", "provider", "revision"),
}


def schema(db: sqlite3.Connection) -> None:
    require(not db.execute(
        "SELECT 1 FROM sqlite_schema WHERE type IN ('view','trigger') "
        "OR lower(name) IN ('json_each','pragma_table_xinfo') OR sql LIKE 'CREATE VIRTUAL%' LIMIT 1"
    ).fetchone())
    for table, columns in EXPECTED.items():
        row = db.execute("SELECT type, rootpage, sql FROM sqlite_schema WHERE name=?", (table,)).fetchone()
        require(row is not None and row[0] == "table" and row[1] > 1 and row[2].startswith("CREATE TABLE "))
        fields = db.execute("SELECT name, hidden FROM pragma_table_xinfo(?) ORDER BY cid", (table,)).fetchall()
        require(fields == [(name, 0) for name in columns])
    db.execute("SELECT key, type FROM json_each('[]')").fetchall()


QUERY = """
SELECT CASE json_extract(record_json,'$.status')
 WHEN 'connected' THEN 'connected' WHEN 'pending' THEN 'pending'
 WHEN 'disconnected' THEN 'disconnected' WHEN 'expired' THEN 'expired' WHEN 'error' THEN 'error' END,
 CASE WHEN json_extract(record_json,'$.status')='connected' AND json_extract(record_json,'$.catalog')='checked'
 THEN CASE WHEN json_array_length(record_json,'$.models')>0 THEN 'listed' ELSE 'empty' END ELSE 'unknown' END
FROM subscription_sessions AS s NOT INDEXED
JOIN subscription_connections AS c NOT INDEXED ON s.installation_id=c.installation_id AND c.provider=s.provider
JOIN installations AS i NOT INDEXED ON i.id=s.installation_id
WHERE s.provider='chatgpt-subscription'
AND (SELECT count(*) FROM subscription_sessions NOT INDEXED WHERE provider='chatgpt-subscription')=1
AND (SELECT count(*) FROM subscription_connections NOT INDEXED WHERE provider='chatgpt-subscription')=1
AND (SELECT count(*) FROM installations NOT INDEXED)=1
AND (SELECT count(*) FROM maintenance_instances NOT INDEXED)=0
AND (SELECT count(*) FROM maintenance_requests NOT INDEXED)=0
AND (SELECT count(phase) FROM maintenance_gate NOT INDEXED)=1
AND (SELECT count(*) FROM maintenance_gate NOT INDEXED WHERE phase='idle')=1
AND typeof(record_json)='text' AND length(record_json) BETWEEN 1 AND 65536
AND json_valid(record_json) AND json_type(record_json)='object'
AND NOT EXISTS (SELECT 1 FROM json_each(record_json) GROUP BY key HAVING count(*)>1)
AND NOT EXISTS (SELECT 1 FROM json_each(record_json,'$.models')
    WHERE type!='object' OR json_type(record_json,fullkey||'.model') IS NOT 'text'
    OR json_type(record_json,fullkey||'.label') IS NOT 'text')
AND json_type(record_json,'$.connectionRevision')='integer' AND c.revision=json_extract(record_json,'$.connectionRevision')
AND c.revision BETWEEN 0 AND 9007199254740991
AND json_extract(record_json,'$.billingRoute')='subscription-provider-managed'
AND json_extract(record_json,'$.catalog') IN ('checked','not-checked','failed')
AND json_type(record_json,'$.models')='array' LIMIT 2
"""


def read(path: Path) -> None:
    require(sys.platform == "darwin" and os.getuid() == os.geteuid() != 0)
    require_sandbox()
    initial = identity(path)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        require(os.path.samestat(initial, os.fstat(fd)))
        idle(fd)
        require(os.pread(fd, 20, 0)[:16] == b"SQLite format 3\0" and os.pread(fd, 2, 18) == b"\1\1")
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0, cached_statements=0)) as db:
            db.executescript("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA query_only=ON; BEGIN;")
            require(db.execute("PRAGMA journal_mode").fetchone() == ("delete",))
            require(db.execute("PRAGMA trusted_schema").fetchone() == (0,))
            require(db.execute("PRAGMA query_only").fetchone() == (1,))
            schema(db)
            db.set_authorizer(permit)
            rows = db.execute(QUERY).fetchall()
            require(len(rows) == 1 and rows[0][0] is not None)
        current = identity(path)
        require(os.path.samestat(initial, current) and initial.st_ctime_ns == current.st_ctime_ns)
        idle(fd)
    finally:
        os.close(fd)
    print(*rows[0])


if __name__ == "__main__":
    read(Path(sys.stdin.read(1025)))
