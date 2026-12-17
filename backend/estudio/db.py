"""SQLite (WAL) schema and connection helpers. No ORM: plain sqlite3."""
import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path

SCHEMA_VERSION = 2

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, nombre TEXT);
INSERT OR IGNORE INTO users(id, nombre) VALUES (1, 'local');

CREATE TABLE IF NOT EXISTS sources(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  kind TEXT NOT NULL CHECK(kind IN ('pdf','docx','image','audio','note')),
  mime TEXT, sha256 TEXT NOT NULL, path TEXT NOT NULL, filename TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','ready','error')),
  error TEXT, consent_external INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS fragments(
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL DEFAULT 1,
  kind TEXT NOT NULL CHECK(kind IN ('text','highlight','underline','strike','ink','handwriting','comment','transcript','note')),
  page INTEGER, bbox TEXT, t_start REAL, t_end REAL, locator TEXT, text TEXT NOT NULL DEFAULT '',
  color TEXT,
  origin TEXT NOT NULL CHECK(origin IN ('text_layer','annotation','color_mask','vlm','asr','user')),
  confidence REAL, confirmed_by_user INTEGER NOT NULL DEFAULT 0, extractor_version TEXT);
CREATE INDEX IF NOT EXISTS fragments_source ON fragments(source_id, kind);

CREATE TABLE IF NOT EXISTS mark_targets(
  mark_id INTEGER NOT NULL REFERENCES fragments(id) ON DELETE CASCADE,
  fragment_id INTEGER NOT NULL REFERENCES fragments(id) ON DELETE CASCADE,
  inicio INTEGER NOT NULL, fin INTEGER NOT NULL,
  PRIMARY KEY(mark_id, fragment_id, inicio));

CREATE VIRTUAL TABLE IF NOT EXISTS fragments_fts USING fts5(
  text, content='fragments', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS fragments_ai AFTER INSERT ON fragments BEGIN
  INSERT INTO fragments_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER IF NOT EXISTS fragments_ad AFTER DELETE ON fragments BEGIN
  INSERT INTO fragments_fts(fragments_fts, rowid, text) VALUES ('delete', old.id, old.text); END;
CREATE TRIGGER IF NOT EXISTS fragments_au AFTER UPDATE OF text ON fragments BEGIN
  INSERT INTO fragments_fts(fragments_fts, rowid, text) VALUES ('delete', old.id, old.text);
  INSERT INTO fragments_fts(rowid, text) VALUES (new.id, new.text); END;

CREATE TABLE IF NOT EXISTS courses(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL DEFAULT 1, titulo TEXT NOT NULL,
  examen_fecha TEXT, formatos TEXT NOT NULL DEFAULT '[]', source_ids TEXT NOT NULL DEFAULT '[]',
  config TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS modules(
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  orden INTEGER NOT NULL, titulo TEXT NOT NULL, fragment_ids TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS artifacts(
  id INTEGER PRIMARY KEY, module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK(tipo IN ('resumen','narracion','mapa','diagrama','examen','ejemplos')),
  estado TEXT NOT NULL DEFAULT 'pending' CHECK(estado IN ('pending','running','ready','error')),
  payload TEXT, citas TEXT, hash TEXT, costo_usd REAL NOT NULL DEFAULT 0, error TEXT,
  UNIQUE(module_id, tipo));
CREATE TABLE IF NOT EXISTS jobs(
  id INTEGER PRIMARY KEY, tipo TEXT NOT NULL, ref_id INTEGER NOT NULL, input_hash TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  estado TEXT NOT NULL DEFAULT 'queued' CHECK(estado IN ('queued','running','done','error')),
  intentos INTEGER NOT NULL DEFAULT 0, locked_until REAL, error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(input_hash, tipo, version));
CREATE TABLE IF NOT EXISTS items(
  id INTEGER PRIMARY KEY, module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK(tipo IN ('mc','oral','razonamiento')), payload TEXT NOT NULL,
  fragment_id INTEGER REFERENCES fragments(id) ON DELETE SET NULL);
CREATE TABLE IF NOT EXISTS reviews(
  item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  fsrs_state TEXT NOT NULL, due_at TEXT);
CREATE TABLE IF NOT EXISTS attempts(
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  puntaje REAL NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS sessions(
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  module_id INTEGER REFERENCES modules(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL DEFAULT 'estudio' CHECK(tipo IN ('estudio','simulacro')),
  nota TEXT, explicacion TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS llm_calls(
  id INTEGER PRIMARY KEY, tarea TEXT NOT NULL, modelo TEXT NOT NULL, tokens_in INTEGER, tokens_out INTEGER,
  costo_usd REAL, ms INTEGER, finish_reason TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS tts_calls(
  id INTEGER PRIMARY KEY, chars INTEGER NOT NULL, voice_id TEXT, ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, tipo TEXT NOT NULL, ref_id INTEGER NOT NULL, status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
"""


def connect(path) -> sqlite3.Connection:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    # isolation_level=None: we issue BEGIN IMMEDIATE ourselves so busy_timeout applies to writers.
    con = sqlite3.connect(path, isolation_level=None, check_same_thread=False, timeout=5)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA busy_timeout=5000")
    con.execute("PRAGMA foreign_keys=ON")
    v = con.execute("PRAGMA user_version").fetchone()[0]
    if v < SCHEMA_VERSION:
        if v == 1:
            _migrate_v1(con)
        con.executescript(SCHEMA)
        con.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
    return con


def _migrate_v1(con):
    """v1 -> v2: courses.config, and 'ejemplos' in the artifacts CHECK (SQLite can't alter a CHECK: rebuild)."""
    con.executescript("""
BEGIN;
ALTER TABLE courses ADD COLUMN config TEXT NOT NULL DEFAULT '{}';
ALTER TABLE artifacts RENAME TO artifacts_v1;
CREATE TABLE artifacts(
  id INTEGER PRIMARY KEY, module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK(tipo IN ('resumen','narracion','mapa','diagrama','examen','ejemplos')),
  estado TEXT NOT NULL DEFAULT 'pending' CHECK(estado IN ('pending','running','ready','error')),
  payload TEXT, citas TEXT, hash TEXT, costo_usd REAL NOT NULL DEFAULT 0, error TEXT,
  UNIQUE(module_id, tipo));
INSERT INTO artifacts SELECT * FROM artifacts_v1;
DROP TABLE artifacts_v1;
COMMIT;""")


@contextmanager
def tx(con: sqlite3.Connection):
    """Short write transaction. Never do heavy work (parsing, LLM, ASR) inside."""
    con.execute("BEGIN IMMEDIATE")
    try:
        yield con
        con.execute("COMMIT")
    except BaseException:
        con.execute("ROLLBACK")
        raise


def insert_fragment(con, source_id: int, f: dict) -> int:
    cols = ("kind", "page", "bbox", "t_start", "t_end", "locator", "text", "color",
            "origin", "confidence", "extractor_version")
    vals = [f.get(c) for c in cols]
    for i, c in enumerate(cols):
        if c in ("bbox", "locator") and vals[i] is not None:
            vals[i] = json.dumps(vals[i])
    cur = con.execute(
        f"INSERT INTO fragments(source_id,{','.join(cols)}) VALUES (?,{','.join('?' * len(cols))})",
        [source_id, *vals])
    return cur.lastrowid


def emit(con, tipo: str, ref_id: int, status: str):
    con.execute("INSERT INTO events(tipo, ref_id, status) VALUES (?,?,?)", (tipo, ref_id, status))
