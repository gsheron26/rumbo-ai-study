"""Backward plan from the exam date and the "Hoy" screen. Deterministic: no LLM, only what is in the DB."""
import json
import re
import unicodedata
from datetime import date, datetime, timezone

MARKS = {"highlight", "underline", "strike", "ink", "handwriting", "comment"}
# "dicen que toma X", "entra Y", "va al parcial"
RUMOR = re.compile(r"\b(toma|toman|tomo|tomar|tomaron|entra|entran|pregunta|preguntan|parcial|final|examen)\b")
STOP = set("""about entre sobre desde hasta donde cuando porque aunque tambien ademas segun durante mediante
contra hacia otros otras estos estas esos esas aquel cada todo todos toda todas mucho mucha muchos muchas
puede pueden tiene tienen hacer hace dicen dijo creo profe profesor profesora clase clases tema temas parte
modulo capitulo unidad pagina paginas toman tomar tomaron entra entran pregunta preguntan parcial examen final
seguro mismo misma sino solo""".split())


def norm(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")


def terms(s: str) -> set[str]:
    return {w for w in re.findall(r"[a-z]{5,}", norm(s)) if w not in STOP}


def modo(dias: int | None) -> str:
    if dias is None or dias > 21:
        return "largo"
    return "corto" if dias <= 7 else "medio"


def priorities(mods: list[dict], notes: list[str], que_entra: str | None) -> list[dict]:
    """Probability-of-being-asked estimate per module, from signals in the material.

    mods: [{id, titulo, text, fuentes, marks}]. Returns {id: {nivel, senales}}.
    shortcut: fixed weights picked by hand; calibrate against real exams once there is data.
    """
    rumors = [terms(n) for n in notes if RUMOR.search(norm(n))]
    topics = [terms(t) for t in re.split(r"[,;\n]+", que_entra or "") if terms(t)]
    out = []
    for m in mods:
        vocab = terms(m["titulo"]) | terms(m["text"])
        senales, score = [], 0.0
        n_rumor = sum(1 for r in rumors if r & vocab)
        if n_rumor:
            score += 2 * n_rumor
            senales.append(f"{n_rumor} nota{'s' if n_rumor > 1 else ''} tuya{'s' if n_rumor > 1 else ''} dice{'n' if n_rumor > 1 else ''} que lo toman")
        if topics:
            if any(t & vocab for t in topics):
                score += 3
                senales.append("figura en lo que dijiste que entra")
            else:
                score -= 3
                senales.append("no figura en lo que dijiste que entra")
        if m["fuentes"] > 1:
            score += m["fuentes"] - 1
            senales.append(f"aparece en {m['fuentes']} fuentes")
        if m["marks"]:
            score += min(m["marks"], 9) / 3
            senales.append(f"{m['marks']} marca{'s' if m['marks'] > 1 else ''} en el material")
        out.append({"id": m["id"], "score": score, "senales": senales})
    if not out:
        return {}
    hi, lo = max(x["score"] for x in out), min(x["score"] for x in out)
    for x in out:  # relative to the course: the strongest signals are "alta", the weakest "baja"
        x["nivel"] = "baja" if x["score"] < 0 or (x["score"] == lo < hi) else "alta" if x["score"] == hi > lo else "media"
    return {x["id"]: {"nivel": x["nivel"], "senales": x["senales"] or ["sin señales: estimación neutra"]} for x in out}


def _module_signals(con, course, mods):
    sids = json.loads(course["source_ids"])
    res = []
    for m in mods:
        ids = m["fragment_ids"]
        rows = con.execute(f"SELECT kind, text, source_id FROM fragments WHERE id IN ({','.join('?' * len(ids))})",
                           ids).fetchall() if ids else []
        text = " ".join(r["text"] for r in rows if r["kind"] not in MARKS)
        title = terms(m["titulo"])
        fuentes = {r["source_id"] for r in rows if r["kind"] not in MARKS}
        if title and sids:  # the module's topic repeated in other sources of the course (slides + book + notes)
            q = " OR ".join(sorted(title))
            fuentes |= {r[0] for r in con.execute(
                f"SELECT DISTINCT f.source_id FROM fragments_fts JOIN fragments f ON f.id=fragments_fts.rowid "
                f"WHERE fragments_fts MATCH ? AND f.source_id IN ({','.join('?' * len(sids))})", [q, *sids])}
        res.append({"id": m["id"], "titulo": m["titulo"], "text": text, "fuentes": len(fuentes),
                    "marks": sum(1 for r in rows if r["kind"] in MARKS)})
    return res


def hoy(con, cid: int, today: date | None = None) -> dict:
    today = today or datetime.now(timezone.utc).date()
    c = con.execute("SELECT * FROM courses WHERE id=?", (cid,)).fetchone()
    cfg = json.loads(c["config"] or "{}")
    mods = [{"id": m["id"], "orden": m["orden"], "titulo": m["titulo"], "fragment_ids": json.loads(m["fragment_ids"])}
            for m in con.execute("SELECT * FROM modules WHERE course_id=? ORDER BY orden, id", (cid,))]
    dias = (date.fromisoformat(c["examen_fecha"][:10]) - today).days if c["examen_fecha"] else None
    m_modo = modo(dias)
    # Notes are global (one local user): "dicen que toma X" counts wherever it was written.
    notes = [r[0] for r in con.execute("SELECT text FROM fragments WHERE kind='note'")]
    prio = priorities(_module_signals(con, c, mods), notes, cfg.get("que_entra"))
    # Mastery = mean of each item's latest attempt (an exam re-take or a simulacro overwrites the old score).
    dominio = {r[0]: r[1] for r in con.execute(
        "SELECT i.module_id, AVG(a.puntaje) FROM attempts a JOIN items i ON i.id=a.item_id "
        "WHERE a.id IN (SELECT MAX(id) FROM attempts GROUP BY item_id) GROUP BY i.module_id")}
    sesiones = {r[0]: r[1] for r in con.execute(
        "SELECT module_id, COUNT(*) FROM sessions WHERE course_id=? AND tipo='estudio' GROUP BY module_id", (cid,))}
    modulos = [{"id": m["id"], "orden": m["orden"], "titulo": m["titulo"], **prio[m["id"]],
                "dominio": dominio.get(m["id"]), "sesiones": sesiones.get(m["id"], 0)} for m in mods]
    rank = {"alta": 0, "media": 1, "baja": 2}

    diagnostico = [m["id"] for m in modulos if m["dominio"] is None] if m_modo == "corto" else []
    if diagnostico:
        hoy_mod = diagnostico[0]
    elif m_modo == "corto":  # only what failed, most likely to be asked first
        pend = sorted(modulos, key=lambda m: (m["dominio"] >= 0.7, rank[m["nivel"]], m["dominio"], m["orden"]))
        hoy_mod = pend[0]["id"] if pend else None
    else:  # in order, but what a simulacro showed weak comes back first
        pend = sorted(modulos, key=lambda m: (not (m["dominio"] is not None and m["dominio"] < 0.6),
                                              m["sesiones"], m["orden"]))
        hoy_mod = pend[0]["id"] if pend else None

    last_sim = con.execute("SELECT MAX(created_at) FROM sessions WHERE course_id=? AND tipo='simulacro'",
                           (cid,)).fetchone()[0]
    first = con.execute("SELECT MIN(created_at) FROM sessions WHERE course_id=?", (cid,)).fetchone()[0]
    since = last_sim or first
    cada = {"largo": 7, "medio": 4}.get(m_modo)
    simulacro = bool(mods) and dias is not None and 0 <= dias <= 1 and not (last_sim and last_sim[:10] == today.isoformat())
    if cada and since and (today - date.fromisoformat(since[:10])).days >= cada:
        simulacro = True

    last = con.execute("SELECT s.nota, s.module_id FROM sessions s WHERE s.course_id=? AND s.tipo='estudio' "
                       "AND COALESCE(s.nota,'')<>'' ORDER BY s.id DESC LIMIT 1", (cid,)).fetchone()
    cur = next((m for m in modulos if m["id"] == hoy_mod), None)
    retomar = ({"texto": last["nota"], "module_id": last["module_id"], "propia": True} if last else
               {"texto": f"Seguís en el módulo {cur['orden']}: {cur['titulo']}." if cur else "Todavía no hay módulos.",
                "module_id": hoy_mod, "propia": False})

    minutos = cfg.get("minutos_dia") or 45
    return {"modo": m_modo, "dias": dias, "sin_habito": minutos <= 10, "minutos": minutos,
            "formato": {"escuchar": "narracion", "ver": "mapa"}.get(cfg.get("preferencia"), "resumen"),
            "retomar": retomar, "module_id": hoy_mod, "diagnostico": diagnostico, "simulacro": simulacro,
            "modulos": modulos}
