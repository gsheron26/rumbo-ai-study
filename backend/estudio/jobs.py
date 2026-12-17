"""SQLite job queue with a lease. The worker (separate process) does heavy work outside transactions."""
import time
import traceback

from . import db

LEASE_S = 600
MAX_TRIES = 3
HANDLERS = {}  # tipo -> fn(con, ref_id); registered by worker.py


def enqueue(con, tipo: str, ref_id: int, input_hash: str, version: int = 1) -> int | None:
    """Idempotent: the same (input_hash, tipo, version) is queued once; a finished or failed one is re-queued (only called when we mean to run it)."""
    with db.tx(con):
        con.execute("INSERT INTO jobs(tipo, ref_id, input_hash, version) VALUES (?,?,?,?) "
                    "ON CONFLICT(input_hash, tipo, version) DO UPDATE SET estado='queued', intentos=0, "
                    "error=NULL, ref_id=excluded.ref_id WHERE estado IN ('error','done')", (tipo, ref_id, input_hash, version))
        row = con.execute("SELECT id FROM jobs WHERE input_hash=? AND tipo=? AND version=?",
                          (input_hash, tipo, version)).fetchone()
        db.emit(con, "job", row["id"], "queued")
    return row["id"]


def lease(con, now: float | None = None):
    now = now or time.time()
    with db.tx(con):
        con.execute("UPDATE jobs SET estado='error', error='demasiados intentos' WHERE estado='running' "
                    "AND locked_until < ? AND intentos >= ?", (now, MAX_TRIES))
        return con.execute(
            "UPDATE jobs SET estado='running', intentos=intentos+1, locked_until=? WHERE id = ("
            " SELECT id FROM jobs WHERE estado='queued' OR (estado='running' AND locked_until < ?)"
            " ORDER BY id LIMIT 1) RETURNING *", (now + LEASE_S, now)).fetchone()


def finish(con, job_id: int, error: str | None = None):
    with db.tx(con):
        con.execute("UPDATE jobs SET estado=?, error=?, locked_until=NULL WHERE id=?",
                    ("error" if error else "done", error, job_id))
        db.emit(con, "job", job_id, "error" if error else "done")


def run_one(con) -> bool:
    job = lease(con)
    if not job:
        return False
    try:
        HANDLERS[job["tipo"]](con, job["ref_id"])
    except Exception as e:  # handler failures are recorded, never crash the worker
        traceback.print_exc()
        finish(con, job["id"], f"{type(e).__name__}: {e}"[:500])
    else:
        finish(con, job["id"])
    return True
