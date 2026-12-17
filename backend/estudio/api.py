"""FastAPI app — the endpoints of docs/contrato-api.md. Listens on 127.0.0.1 only (serve.py)."""
import asyncio
import json
import os
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel

from . import config, db, gen, ingest, jobs, llm, plan

app = FastAPI(title="EstudioApp API", version="0")
app.add_middleware(CORSMiddleware, allow_origins=["http://127.0.0.1:5173"], allow_methods=["*"],
                   allow_headers=["*"])

Tipo = Literal["resumen", "narracion", "mapa", "diagrama", "examen", "ejemplos"]
MARK_KINDS = "('highlight','underline','strike','ink','handwriting','comment')"
MODULE_MARK_KINDS = MARK_KINDS[:-1] + ",'note')"


def get_con():
    con = db.connect(config.db_path())
    try:
        yield con
    finally:
        con.close()


def _max_bytes():
    return config.models()["limits"]["max_upload_mb"] * 1024 * 1024


def _row_or_404(con, sql, args):
    r = con.execute(sql, args).fetchone()
    if not r:
        raise HTTPException(404, "no existe")
    return r


async def _save_upload(request: Request, up: UploadFile, dest_dir: Path) -> Path:
    """Copy the (already spooled) upload with a byte counter; 413 past the limit."""
    limit = _max_bytes()
    if int(request.headers.get("content-length") or 0) > limit + 1024 * 1024:
        raise HTTPException(413, f"archivo mayor a {config.models()['limits']['max_upload_mb']} MB")
    dest_dir.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=dest_dir)  # never the client's filename as a path
    n = 0
    with os.fdopen(fd, "wb") as f:
        while chunk := await up.read(1 << 20):
            n += len(chunk)
            if n > limit:
                f.close()
                os.unlink(tmp)
                raise HTTPException(413, "archivo demasiado grande")
            f.write(chunk)
    return Path(tmp)


# ---------- sources ----------
@app.post("/api/sources", status_code=201)
async def upload_source(request: Request, file: UploadFile, consent_external: bool = Form(False),
                        con=Depends(get_con)):
    name = Path(file.filename or "archivo").name[:200]
    if not ingest.kind_of(name):
        raise HTTPException(415, "tipo de archivo no soportado")
    tmp = await _save_upload(request, file, config.DATA / "tmp")
    try:
        sid = ingest.add_source(con, tmp, filename=name, consent=consent_external)
    finally:
        tmp.unlink(missing_ok=True)
    if sid is None:
        raise HTTPException(415, "el contenido no coincide con la extensión")
    s = con.execute("SELECT * FROM sources WHERE id=?", (sid,)).fetchone()
    jobs.enqueue(con, "ingest", sid, f"{s['sha256']}:{sid}")
    return {"id": sid, "filename": s["filename"], "kind": s["kind"], "status": s["status"]}


@app.get("/api/sources")
def list_sources(con=Depends(get_con)):
    return [{**dict(r), "error": r["error"] or None} for r in con.execute(
        f"SELECT s.id, s.filename, s.kind, s.status, s.error, (SELECT COUNT(*) FROM fragments f WHERE "
        f"f.source_id=s.id AND f.kind IN {MARK_KINDS}) AS marks_count FROM sources s ORDER BY s.id")]


@app.get("/api/sources/{sid}/file")
def source_file(sid: int, con=Depends(get_con)):
    s = _row_or_404(con, "SELECT * FROM sources WHERE id=?", (sid,))
    return FileResponse(s["path"], media_type=s["mime"] or "application/octet-stream", filename=s["filename"],
                        content_disposition_type="inline")


def _frag_out(r):
    return {"id": r["id"], "source_id": r["source_id"], "kind": r["kind"], "page": r["page"],
            "bbox": json.loads(r["bbox"]) if r["bbox"] else None, "t_start": r["t_start"], "t_end": r["t_end"],
            "text": r["text"], "color": r["color"], "origin": r["origin"], "confidence": r["confidence"],
            "confirmed_by_user": bool(r["confirmed_by_user"])}


@app.get("/api/sources/{sid}/fragments")
def list_fragments(sid: int, kind: str | None = None, con=Depends(get_con)):
    _row_or_404(con, "SELECT id FROM sources WHERE id=?", (sid,))
    sql, args = "SELECT * FROM fragments WHERE source_id=?", [sid]
    if kind:
        sql, args = sql + " AND kind=?", args + [kind]
    return [_frag_out(r) for r in con.execute(sql + " ORDER BY page, id", args)]


@app.get("/api/fragments/{fid}")
def get_fragment(fid: int, con=Depends(get_con)):
    return _frag_out(_row_or_404(con, "SELECT * FROM fragments WHERE id=?", (fid,)))


class FragmentPatch(BaseModel):
    text: str | None = None
    confirmed_by_user: bool | None = None


@app.patch("/api/fragments/{fid}")
def patch_fragment(fid: int, body: FragmentPatch, con=Depends(get_con)):
    _row_or_404(con, "SELECT id FROM fragments WHERE id=?", (fid,))
    with db.tx(con):
        if body.text is not None:
            con.execute("UPDATE fragments SET text=?, origin='user', confirmed_by_user=1 WHERE id=?",
                        (body.text, fid))
        if body.confirmed_by_user is not None:
            con.execute("UPDATE fragments SET confirmed_by_user=? WHERE id=?", (int(body.confirmed_by_user), fid))
    return _frag_out(con.execute("SELECT * FROM fragments WHERE id=?", (fid,)).fetchone())


def delete_source(con, sid: int):
    """Everything derived from the source goes: blob, fragments (+FTS, marks), artifacts, audio, items, jobs."""
    s = _row_or_404(con, "SELECT * FROM sources WHERE id=?", (sid,))
    fids = {r[0] for r in con.execute("SELECT id FROM fragments WHERE source_id=?", (sid,))}
    audio = []
    with db.tx(con):
        for m in con.execute("SELECT id, fragment_ids FROM modules").fetchall():
            ids = json.loads(m["fragment_ids"])
            if fids & set(ids):
                audio += [r[0] for r in con.execute(
                    "SELECT id FROM artifacts WHERE module_id=? AND tipo='narracion'", (m["id"],))]
                con.execute("DELETE FROM artifacts WHERE module_id=?", (m["id"],))  # the cache
                con.execute("DELETE FROM items WHERE module_id=?", (m["id"],))
                con.execute("UPDATE modules SET fragment_ids=? WHERE id=?",
                            (json.dumps([i for i in ids if i not in fids]), m["id"]))
        for c in con.execute("SELECT id, source_ids FROM courses").fetchall():
            ids = json.loads(c["source_ids"])
            if sid in ids:
                con.execute("UPDATE courses SET source_ids=? WHERE id=?", (json.dumps([i for i in ids if i != sid]), c["id"]))
        con.execute("DELETE FROM jobs WHERE tipo='ingest' AND ref_id=?", (sid,))
        con.execute("DELETE FROM sources WHERE id=?", (sid,))  # cascades fragments, mark_targets; FTS by trigger
        shared = con.execute("SELECT COUNT(*) FROM sources WHERE sha256=?", (s["sha256"],)).fetchone()[0]
        db.emit(con, "source", sid, "deleted")
    for aid in audio:
        gen.audio_path(aid).unlink(missing_ok=True)
    if not shared:
        Path(s["path"]).unlink(missing_ok=True)


@app.delete("/api/sources/{sid}", status_code=204)
def remove_source(sid: int, con=Depends(get_con)):
    delete_source(con, sid)
    return Response(status_code=204)


class NoteIn(BaseModel):
    pensamiento: str
    cita: str | None = None
    fuente: str | None = None
    fecha: str
    consent_external: bool = False


@app.post("/api/notes", status_code=201)
def create_note(body: NoteIn, con=Depends(get_con)):
    """P·C·F note -> a 'note' source with one 'note' fragment, through the same ingest job as an upload."""
    text = body.pensamiento.strip()
    if body.cita:
        text += f"\n\n«{body.cita.strip()}»" + (f" — {body.fuente.strip()}" if body.fuente else "")
    elif body.fuente:
        text += f"\n\nFuente: {body.fuente.strip()}"
    if not text or len(text) > 20000:
        raise HTTPException(422, "la nota está vacía o es demasiado larga")
    tmpdir = config.DATA / "tmp"
    tmpdir.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=tmpdir, suffix=".md")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    try:
        name = f"Nota {body.fecha[:10]}.md".replace("/", "-").replace("\\", "-")
        sid = ingest.add_source(con, Path(tmp), filename=name, consent=body.consent_external)
    finally:
        Path(tmp).unlink(missing_ok=True)
    s = con.execute("SELECT * FROM sources WHERE id=?", (sid,)).fetchone()
    jobs.enqueue(con, "ingest", sid, f"{s['sha256']}:{sid}")
    return {"id": sid, "filename": s["filename"], "kind": s["kind"], "status": s["status"]}


# ---------- courses ----------
ItemTipo = Literal["mc", "oral", "razonamiento"]
CONFIG_KEYS = ("tipo_examen", "minutos_dia", "preferencia", "que_entra")


class CourseConfig(BaseModel):
    tipo_examen: list[ItemTipo] | None = None
    minutos_dia: int | None = None
    preferencia: Literal["leer", "escuchar", "ver"] | None = None
    que_entra: str | None = None  # optional; without it, priority is inferred from the material


class CourseIn(CourseConfig):
    titulo: str
    examen_fecha: str | None = None
    source_ids: list[int]
    formatos: list[Tipo] = []


class CoursePatch(CourseConfig):
    examen_fecha: str | None = None


def _check_sources(con, ids):
    if ids:
        q = ",".join("?" * len(ids))
        if con.execute(f"SELECT COUNT(*) FROM sources WHERE id IN ({q})", ids).fetchone()[0] != len(set(ids)):
            raise HTTPException(422, "alguna fuente no existe")


class ModuleIn(BaseModel):
    id: int | None = None
    orden: int
    titulo: str
    fragment_ids: list[int]


def _modules(con, cid):
    return [{"id": m["id"], "orden": m["orden"], "titulo": m["titulo"], "fragment_ids": json.loads(m["fragment_ids"])}
            for m in con.execute("SELECT * FROM modules WHERE course_id=? ORDER BY orden, id", (cid,))]


@app.post("/api/courses", status_code=201)
def create_course(body: CourseIn, con=Depends(get_con)):
    _check_sources(con, body.source_ids)
    with db.tx(con):
        cid = con.execute("INSERT INTO courses(titulo, examen_fecha, formatos, source_ids, config) VALUES (?,?,?,?,?)",
                          (body.titulo, body.examen_fecha, json.dumps(body.formatos), json.dumps(body.source_ids),
                           body.model_dump_json(include=set(CONFIG_KEYS), exclude_none=True))).lastrowid
    return {"id": cid}


@app.get("/api/courses")
def list_courses(con=Depends(get_con)):
    return [dict(r) for r in con.execute("SELECT id, titulo, examen_fecha FROM courses ORDER BY id DESC")]


@app.patch("/api/courses/{cid}")
def patch_course(cid: int, body: CoursePatch, con=Depends(get_con)):
    c = _row_or_404(con, "SELECT * FROM courses WHERE id=?", (cid,))
    cfg = {**json.loads(c["config"]), **body.model_dump(include=set(CONFIG_KEYS), exclude_unset=True)}
    with db.tx(con):
        con.execute("UPDATE courses SET config=?, examen_fecha=? WHERE id=?",
                    (json.dumps(cfg), body.examen_fecha if "examen_fecha" in body.model_fields_set else c["examen_fecha"],
                     cid))
    return get_course(cid, con)


class SourcesIn(BaseModel):
    source_ids: list[int]


@app.post("/api/courses/{cid}/sources")
def add_course_sources(cid: int, body: SourcesIn, con=Depends(get_con)):
    """Continuous material: new sources become new modules. Never re-proposes the course (that would delete
    modules -> items -> reviews, i.e. the FSRS history)."""
    c = _row_or_404(con, "SELECT * FROM courses WHERE id=?", (cid,))
    _check_sources(con, body.source_ids)
    old = json.loads(c["source_ids"])
    new = [i for i in dict.fromkeys(body.source_ids) if i not in old]
    mods = gen.propose(con, cid, new) if new else []  # LLM outside the transaction
    with db.tx(con):
        n = con.execute("SELECT COALESCE(MAX(orden),0) FROM modules WHERE course_id=?", (cid,)).fetchone()[0]
        for i, m in enumerate(mods):
            con.execute("INSERT INTO modules(course_id, orden, titulo, fragment_ids) VALUES (?,?,?,?)",
                        (cid, n + i + 1, m["titulo"], json.dumps(m["fragment_ids"])))
        con.execute("UPDATE courses SET source_ids=? WHERE id=?", (json.dumps(old + new), cid))
    return get_course(cid, con)


class SessionIn(BaseModel):
    tipo: Literal["estudio", "simulacro"] = "estudio"
    module_id: int | None = None
    nota: str | None = None
    explicacion: str | None = None


@app.post("/api/courses/{cid}/sessions", status_code=201)
def create_session(cid: int, body: SessionIn, con=Depends(get_con)):
    _row_or_404(con, "SELECT id FROM courses WHERE id=?", (cid,))
    if body.module_id is not None:
        _row_or_404(con, "SELECT id FROM modules WHERE id=? AND course_id=?", (body.module_id, cid))
    with db.tx(con):
        sid = con.execute("INSERT INTO sessions(course_id, module_id, tipo, nota, explicacion) VALUES (?,?,?,?,?)",
                          (cid, body.module_id, body.tipo, (body.nota or "")[:2000] or None,
                           (body.explicacion or "")[:4000] or None)).lastrowid
    return {"id": sid}


@app.get("/api/courses/{cid}/hoy")
def course_today(cid: int, con=Depends(get_con)):
    _row_or_404(con, "SELECT id FROM courses WHERE id=?", (cid,))
    out = plan.hoy(con, cid)
    # One retrieval question from this course's due FSRS cards; MC first (graded for free, no ASR or LLM).
    now = datetime.now(timezone.utc).isoformat()
    r = con.execute("SELECT i.*, r.fsrs_state FROM reviews r JOIN items i ON i.id=r.item_id JOIN modules m "
                    "ON m.id=i.module_id WHERE m.course_id=? AND r.due_at <= ? ORDER BY i.tipo<>'mc', r.due_at "
                    "LIMIT 1", (cid, now)).fetchone()
    out["repaso"] = {**_item_out(r), "module_id": r["module_id"], "fsrs_state": json.loads(r["fsrs_state"])} if r else None
    return out


@app.post("/api/courses/{cid}/proposal")
def course_proposal(cid: int, con=Depends(get_con)):
    _row_or_404(con, "SELECT id FROM courses WHERE id=?", (cid,))
    mods = gen.propose(con, cid)  # LLM outside the transaction
    with db.tx(con):
        con.execute("DELETE FROM modules WHERE course_id=?", (cid,))
        for i, m in enumerate(mods):
            con.execute("INSERT INTO modules(course_id, orden, titulo, fragment_ids) VALUES (?,?,?,?)",
                        (cid, i + 1, m["titulo"], json.dumps(m["fragment_ids"])))
    return {"modules": _modules(con, cid)}


@app.put("/api/courses/{cid}/modules")
def put_modules(cid: int, body: list[ModuleIn], con=Depends(get_con)):
    _row_or_404(con, "SELECT id FROM courses WHERE id=?", (cid,))
    with db.tx(con):
        keep = [m.id for m in body if m.id]
        q = ",".join("?" * len(keep))
        con.execute(f"DELETE FROM modules WHERE course_id=?" + (f" AND id NOT IN ({q})" if keep else ""),
                    [cid, *keep])
        for m in body:
            ids = json.dumps(m.fragment_ids)
            if m.id and con.execute("SELECT 1 FROM modules WHERE id=? AND course_id=?", (m.id, cid)).fetchone():
                con.execute("UPDATE modules SET orden=?, titulo=?, fragment_ids=? WHERE id=?",
                            (m.orden, m.titulo, ids, m.id))
            else:
                con.execute("INSERT INTO modules(course_id, orden, titulo, fragment_ids) VALUES (?,?,?,?)",
                            (cid, m.orden, m.titulo, ids))
    return _modules(con, cid)  # stale artifacts are detected by hash on the next GET


@app.get("/api/courses/{cid}")
def get_course(cid: int, con=Depends(get_con)):
    c = _row_or_404(con, "SELECT * FROM courses WHERE id=?", (cid,))
    return {"id": c["id"], "titulo": c["titulo"], "examen_fecha": c["examen_fecha"],
            "formatos": json.loads(c["formatos"]), "source_ids": json.loads(c["source_ids"]),
            **{k: None for k in CONFIG_KEYS}, **json.loads(c["config"]), "modules": _modules(con, cid),
            "sin_consentimiento": _sin_consentimiento(con, json.loads(c["source_ids"]))}


def _sin_consentimiento(con, sids: list[int]) -> bool:
    q = ",".join("?" * len(sids))
    return bool(sids) and con.execute(f"SELECT 1 FROM sources WHERE consent_external=0 AND id IN ({q})", sids).fetchone() is not None


@app.post("/api/courses/{cid}/consent")
def grant_consent(cid: int, con=Depends(get_con)):
    """The student allows sending this course's material to external AI (opt-in at upload is easy to miss).
    The caller re-proposes the modules: without consent the proposal fell back to one module per source."""
    c = _row_or_404(con, "SELECT source_ids FROM courses WHERE id=?", (cid,))
    sids = json.loads(c["source_ids"])
    with db.tx(con):
        con.execute(f"UPDATE sources SET consent_external=1 WHERE id IN ({','.join('?' * len(sids))})", sids)
    return get_course(cid, con)


# ---------- artifacts ----------
def ensure_artifact(con, mid: int, tipo: str, retry=False):
    h = gen.artifact_hash(con, mid, tipo)
    a = con.execute("SELECT * FROM artifacts WHERE module_id=? AND tipo=?", (mid, tipo)).fetchone()
    if a and a["hash"] == h and not (retry and a["estado"] == "error"):
        return a
    with db.tx(con):
        if a:
            con.execute("UPDATE artifacts SET estado='pending', payload=NULL, citas=NULL, error=NULL, hash=? "
                        "WHERE id=?", (h, a["id"]))
            aid = a["id"]
        else:
            aid = con.execute("INSERT INTO artifacts(module_id, tipo, hash) VALUES (?,?,?)", (mid, tipo, h)).lastrowid
        db.emit(con, "artifact", aid, "pending")
    jobs.enqueue(con, "artifact", aid, f"{h}:{aid}")
    return con.execute("SELECT * FROM artifacts WHERE id=?", (aid,)).fetchone()


@app.get("/api/modules/{mid}/artifacts/{tipo}")
def get_artifact(mid: int, tipo: Tipo, reintentar: bool = False, con=Depends(get_con)):
    _row_or_404(con, "SELECT id FROM modules WHERE id=?", (mid,))
    a = ensure_artifact(con, mid, tipo, retry=reintentar)
    out = {"id": a["id"], "estado": a["estado"]}
    if a["estado"] == "ready":
        out["payload"] = json.loads(a["payload"])
        if tipo in ("resumen", "ejemplos"):
            out["citas"] = json.loads(a["citas"] or "[]")
    if a["estado"] == "error":
        out["error"] = a["error"]
    return out


@app.get("/api/modules/{mid}/marks")
def module_marks(mid: int, con=Depends(get_con)):
    """Marks in the module: listed directly, anchored (mark_targets) to its text, or unanchored on its pages."""
    m = _row_or_404(con, "SELECT fragment_ids FROM modules WHERE id=?", (mid,))
    ids = json.loads(m["fragment_ids"])
    if not ids:
        return []
    q = ",".join("?" * len(ids))
    return [_frag_out(r) for r in con.execute(
        f"SELECT * FROM fragments f WHERE kind IN {MODULE_MARK_KINDS} AND (id IN ({q}) OR id IN "
        f"(SELECT mark_id FROM mark_targets WHERE fragment_id IN ({q})) OR (id NOT IN (SELECT mark_id FROM "
        f"mark_targets) AND EXISTS (SELECT 1 FROM fragments x WHERE x.id IN ({q}) AND x.kind='text' "
        f"AND x.source_id=f.source_id AND x.page=f.page))) ORDER BY source_id, page, id", ids * 3)]


@app.get("/api/artifacts/{aid}/audio")
def artifact_audio(aid: int, con=Depends(get_con)):
    _row_or_404(con, "SELECT id FROM artifacts WHERE id=? AND tipo='narracion' AND estado='ready'", (aid,))
    p = gen.audio_path(aid)
    if not p.exists():
        raise HTTPException(404, "audio no disponible")
    return FileResponse(p, media_type="audio/mpeg")


# ---------- exam & review ----------
def _item_out(r):
    p = json.loads(r["payload"])  # never send the key or the rubric to the client
    return {"id": r["id"], "tipo": r["tipo"], "enunciado": p["enunciado"],
            **({"opciones": p["opciones"]} if r["tipo"] == "mc" else {}), "fragment_id": r["fragment_id"]}


@app.get("/api/modules/{mid}/items")
def list_items(mid: int, tipo: ItemTipo | None = None, con=Depends(get_con)):
    _row_or_404(con, "SELECT id FROM modules WHERE id=?", (mid,))
    rows = con.execute("SELECT * FROM items WHERE module_id=?" + (" AND tipo=?" if tipo else "") + " ORDER BY id",
                       (mid, tipo) if tipo else (mid,)).fetchall()
    if not con.execute("SELECT 1 FROM items WHERE module_id=?", (mid,)).fetchone():
        ensure_artifact(con, mid, "examen")  # the exam is generated lazily like any artifact
    done = {r[0] for r in con.execute("SELECT DISTINCT a.item_id FROM attempts a JOIN items i ON i.id=a.item_id "
                                      "WHERE i.module_id=?", (mid,))}
    return [{**_item_out(r), "respondida": r["id"] in done} for r in rows]


@app.post("/api/modules/{mid}/items/more", status_code=201)
async def more_items(mid: int, con=Depends(get_con)):
    """5 new multiple-choice questions appended to the module (the answered ones and their reviews stay)."""
    _row_or_404(con, "SELECT id FROM modules WHERE id=?", (mid,))
    try:
        ids = await asyncio.to_thread(gen.mas_preguntas, con, mid)
    except (llm.LLMError, llm.LLMUnavailable, gen.NoConsent, ValueError) as e:
        raise HTTPException(503, str(e))
    q = ",".join("?" * len(ids))
    rows = con.execute(f"SELECT * FROM items WHERE id IN ({q}) ORDER BY id", ids).fetchall() if ids else []
    return [{**_item_out(r), "respondida": False} for r in rows]


@app.post("/api/items/{iid}/answer")
async def answer_item(iid: int, request: Request, con=Depends(get_con)):
    item = _row_or_404(con, "SELECT * FROM items WHERE id=?", (iid,))
    out = await _grade(item, request, con)
    score = out.get("puntaje", 1.0 if out.get("correcta") else 0.0)
    with db.tx(con):  # every answer feeds the plan: diagnostic, simulacro and exam all re-rank modules
        con.execute("INSERT INTO attempts(item_id, puntaje) VALUES (?,?)", (iid, score))
    return out


async def _grade(item, request: Request, con):
    p = json.loads(item["payload"])
    try:
        if item["tipo"] == "mc":
            r = (await request.json()).get("respuesta")
            idx = p["opciones"].index(r) if isinstance(r, str) and r in p["opciones"] else r
            return {"correcta": idx == p["correcta"], "feedback": p.get("explicacion", ""),
                    "respuesta_correcta": p["opciones"][p["correcta"]], "fragment_id": item["fragment_id"]}
        if item["tipo"] == "razonamiento":
            text = str((await request.json()).get("respuesta", ""))[:20000]
            return await asyncio.to_thread(gen.grade_open, con, item, text)
        if request.headers.get("content-type", "").startswith("application/json"):
            text = str((await request.json()).get("transcripcion", ""))[:20000]  # user-corrected transcript
            return {"transcripcion": text, **(await asyncio.to_thread(gen.grade_open, con, item, text))}
        form = await request.form()
        up = form.get("audio")
        if not hasattr(up, "read"):
            raise HTTPException(422, "falta el campo 'audio'")
        tmp = await _save_upload(request, up, config.DATA / "tmp")
        try:
            from . import audio
            tr = await asyncio.to_thread(audio.extract, tmp)  # local ASR: audio never leaves the machine
        finally:
            tmp.unlink(missing_ok=True)
        text = " ".join(f["text"] for f in tr["fragments"])
        return {"transcripcion": text, **(await asyncio.to_thread(gen.grade_open, con, item, text))}
    except (llm.LLMError, llm.LLMUnavailable, gen.NoConsent) as e:
        raise HTTPException(503, str(e))


@app.get("/api/reviews/due")
def reviews_due(con=Depends(get_con)):
    now = datetime.now(timezone.utc).isoformat()
    return [{"item_id": r["item_id"], "due_at": r["due_at"], "fsrs_state": json.loads(r["fsrs_state"])}
            for r in con.execute("SELECT * FROM reviews WHERE due_at <= ? ORDER BY due_at", (now,))]


class ReviewIn(BaseModel):
    fsrs_state: dict


@app.put("/api/reviews/{iid}")
def put_review(iid: int, body: ReviewIn, con=Depends(get_con)):
    _row_or_404(con, "SELECT id FROM items WHERE id=?", (iid,))
    due = body.fsrs_state.get("due")
    if due:  # normalise to UTC ISO so string comparison works
        due = datetime.fromisoformat(str(due).replace("Z", "+00:00")).astimezone(timezone.utc).isoformat()
    with db.tx(con):
        con.execute("INSERT INTO reviews(item_id, fsrs_state, due_at) VALUES (?,?,?) ON CONFLICT(item_id) "
                    "DO UPDATE SET fsrs_state=excluded.fsrs_state, due_at=excluded.due_at",
                    (iid, json.dumps(body.fsrs_state), due))
    return {"item_id": iid, "due_at": due}


# ---------- events & usage ----------
@app.get("/api/events")
async def events(request: Request, since: int | None = Query(None)):
    con = db.connect(config.db_path())
    last = request.headers.get("last-event-id") or since
    last = int(last) if last is not None else con.execute("SELECT COALESCE(MAX(id),0) FROM events").fetchone()[0]

    async def stream():
        nonlocal last
        quiet = time.monotonic()
        try:
            while not await request.is_disconnected():
                rows = con.execute("SELECT * FROM events WHERE id>? ORDER BY id LIMIT 200", (last,)).fetchall()
                for r in rows:
                    last = r["id"]
                    yield f"id: {r['id']}\ndata: {json.dumps({'tipo': r['tipo'], 'id': r['ref_id'], 'status': r['status']})}\n\n"
                if rows:
                    quiet = time.monotonic()
                elif time.monotonic() - quiet > 15:
                    quiet = time.monotonic()
                    yield ": ping\n\n"
                await asyncio.sleep(0.5)
        finally:
            con.close()

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.get("/api/usage")
def usage(con=Depends(get_con)):
    return {"llm_usd": round(llm.spent_usd(con), 6),
            "tts_chars": con.execute("SELECT COALESCE(SUM(chars),0) FROM tts_calls").fetchone()[0],
            "tope_llm_usd": config.models()["openrouter"]["spend_cap_usd"],
            "por_tarea": [dict(r) for r in con.execute(
                "SELECT tarea, COUNT(*) AS llamadas, ROUND(SUM(costo_usd),6) AS llm_usd, CAST(AVG(ms) AS INT) AS "
                "ms_promedio FROM llm_calls GROUP BY tarea ORDER BY tarea")]}

