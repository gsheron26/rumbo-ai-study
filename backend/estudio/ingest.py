"""Ingest: file -> blob on disk -> extractor (heavy, no transaction) -> one short commit."""
import hashlib
import json
import mimetypes
import shutil
from pathlib import Path

from . import config, db, llm

KINDS = {".pdf": "pdf", ".docx": "docx", ".png": "image", ".jpg": "image", ".jpeg": "image",
         ".webp": "image", ".mp3": "audio", ".m4a": "audio", ".wav": "audio", ".ogg": "audio",
         ".webm": "audio", ".txt": "note", ".md": "note"}
PDF_TEXT_ENGINE = "auto"  # auto|docling|plumber; tests and --text-engine set it
MAGIC = {"pdf": [b"%PDF-"], "docx": [b"PK\x03\x04"],
         "image": [b"\x89PNG", b"\xff\xd8\xff", b"RIFF"]}


def kind_of(name: str, head: bytes = b"") -> str | None:
    kind = KINDS.get(Path(name).suffix.lower())
    if kind in MAGIC and head and not any(head.startswith(m) for m in MAGIC[kind]):
        return None  # extension lies about the content
    return kind


def blob_path(sha: str) -> Path:
    return config.DATA / "blobs" / sha


def store_blob(src: Path) -> tuple[str, Path]:
    h = hashlib.sha256()
    with open(src, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    sha = h.hexdigest()
    dst = blob_path(sha)
    if not dst.exists():
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
    return sha, dst


def add_source(con, src: Path, *, filename=None, consent=False) -> int | None:
    filename = filename or src.name
    with open(src, "rb") as f:
        kind = kind_of(filename, f.read(8))
    if not kind:
        return None
    sha, dst = store_blob(src)
    with db.tx(con):
        sid = con.execute(
            "INSERT INTO sources(kind,mime,sha256,path,filename,consent_external) VALUES (?,?,?,?,?,?)",
            (kind, mimetypes.guess_type(filename)[0], sha, str(dst), filename, int(consent))).lastrowid
        db.emit(con, "source", sid, "queued")
    return sid


def make_vlm(con, consent: bool):
    if not consent or not config.secret("OPENROUTER_API_KEY"):
        return None
    from .vlm import transcriber
    return transcriber(con)


def extract(con, source) -> dict:
    """Heavy part. Runs outside any transaction."""
    path, kind = Path(source["path"]), source["kind"]
    vlm = make_vlm(con, bool(source["consent_external"]))
    if kind == "pdf":
        from . import pdf
        return pdf.extract(path, vlm=vlm, text_engine=PDF_TEXT_ENGINE)
    if kind == "docx":
        from . import docx_
        return docx_.extract(path)
    if kind == "note":
        return {"fragments": [{"kind": "note", "text": path.read_text(encoding="utf-8", errors="replace"),
                               "origin": "user", "confidence": 1.0, "extractor_version": "note-0.1"}],
                "report": {}}
    if kind == "image":
        if not vlm:
            return {"fragments": [], "report": {"vlm": "skipped (sin consentimiento o sin OPENROUTER_API_KEY)"}}
        from PIL import Image
        with Image.open(path) as im:
            r = vlm(im.convert("RGB"), "image")
        return {"fragments": [{"kind": "text", "text": r["text"], "origin": "vlm", "confidence": r["confidence"],
                               "locator": {"disagreements": r["diffs"]}, "extractor_version": "vlm-0.1"}],
                "report": {"vlm": "on"}}
    if kind == "audio":
        from . import audio
        return audio.extract(path)
    raise ValueError(kind)


def save(con, source_id: int, result: dict):
    """One short commit: replace this source's fragments + mark_targets, mark ready."""
    with db.tx(con):
        con.execute("DELETE FROM fragments WHERE source_id=?", (source_id,))
        ids = [db.insert_fragment(con, source_id, f) for f in result["fragments"]]
        for f, fid in zip(result["fragments"], ids):
            for ti, s, e in f.get("targets", []):
                con.execute("INSERT OR IGNORE INTO mark_targets(mark_id,fragment_id,inicio,fin) VALUES (?,?,?,?)",
                            (fid, ids[ti], s, e))
        con.execute("UPDATE sources SET status='ready', error=NULL, meta=? WHERE id=?",
                    (json.dumps(result.get("report", {}), ensure_ascii=False), source_id))
        db.emit(con, "source", source_id, "ready")


def fail(con, source_id: int, err: str):
    with db.tx(con):
        con.execute("UPDATE sources SET status='error', error=? WHERE id=?", (err[:500], source_id))
        db.emit(con, "source", source_id, "error")


def run(con, source_id: int):
    src = con.execute("SELECT * FROM sources WHERE id=?", (source_id,)).fetchone()
    with db.tx(con):
        con.execute("UPDATE sources SET status='processing' WHERE id=?", (source_id,))
        db.emit(con, "source", source_id, "processing")
    try:
        result = extract(con, src)
    except (llm.LLMError, llm.LLMUnavailable) as e:
        fail(con, source_id, f"LLM: {e}")
        return
    except Exception as e:  # a broken file must not kill the worker
        fail(con, source_id, f"{type(e).__name__}: {e}")
        return
    save(con, source_id, result)
