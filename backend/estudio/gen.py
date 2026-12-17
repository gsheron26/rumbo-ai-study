"""Generation: module proposal, artifacts (resumen/mapa/diagrama/narracion/examen), grading.

User material always goes inside wrap_doc() as data; models get no tools.
"""
import hashlib
import json
import re

from . import config, db, llm, tts
from .textutil import locate

PROMPT_VERSION = 3  # 2: [^N] markers in the summary; 3: citations judged per sentence
MAX_CONTEXT_CHARS = 150_000  # shortcut: truncates huge modules; use gemini long-context task if needed


MARK_KINDS = {"highlight", "underline", "strike", "ink", "handwriting", "comment"}


class NoConsent(RuntimeError):
    pass


# ---------- material ----------
def module_material(con, module_id: int):
    m = con.execute("SELECT * FROM modules WHERE id=?", (module_id,)).fetchone()
    ids = json.loads(m["fragment_ids"])
    if not ids:
        return m, [], []
    q = ",".join("?" * len(ids))
    frags = con.execute(f"SELECT f.*, s.consent_external FROM fragments f JOIN sources s ON s.id=f.source_id "
                        f"WHERE f.id IN ({q}) ORDER BY f.source_id, f.page, f.id", ids).fetchall()
    marks = con.execute(
        f"SELECT f.kind, f.text AS nota, t.fragment_id, substr(x.text, t.inicio+1, t.fin-t.inicio) AS marcado "
        f"FROM mark_targets t JOIN fragments f ON f.id=t.mark_id JOIN fragments x ON x.id=t.fragment_id "
        f"WHERE t.fragment_id IN ({q})", ids).fetchall()
    return m, frags, marks


def require_consent(frags):
    if any(not f["consent_external"] for f in frags):
        raise NoConsent("alguna fuente del módulo no tiene consentimiento para enviarse a proveedores externos")


def material_prompt(frags, marks) -> str:
    body, n = [], 0
    for f in frags:
        if f["kind"] in ("text", "transcript", "note", "handwriting", "comment") and f["text"].strip():
            line = f"[F{f['id']}] {f['text']}"
            n += len(line)
            if n > MAX_CONTEXT_CHARS:
                break
            body.append(line)
    out = "\n".join(body)
    if marks:
        out += "\n\nLO QUE EL ALUMNO MARCÓ (priorizalo):\n" + "\n".join(
            f"- {m['kind']} en F{m['fragment_id']}: «{m['marcado'] or m['nota']}»" for m in marks)
    return llm.wrap_doc(out)


def _hash(*parts) -> str:
    return hashlib.sha256(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()


def safe_md(s: str) -> str:
    return s.replace("<", "&lt;")  # Markdown without raw HTML


# ---------- proposal ----------
PROPOSAL_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["modules"],
                   "properties": {"modules": {"type": "array", "items": {
                       "type": "object", "additionalProperties": False, "required": ["titulo", "desde"],
                       "properties": {"titulo": {"type": "string"}, "desde": {"type": "integer"}}}}}}


def split_at(content_ids: list[int], starts: list[tuple[str, int]]) -> list[dict] | None:
    """Contiguous modules from (titulo, first fragment id) pairs. Listing every id made the model's answer
    grow with the material (995 fragments cut it at max_tokens); the first id per module is enough."""
    pos = {fid: i for i, fid in enumerate(content_ids)}
    cuts, seen = [], set()
    for titulo, fid in sorted((t for t in starts if t[1] in pos), key=lambda t: pos[t[1]]):
        if pos[fid] not in seen:
            seen.add(pos[fid])
            cuts.append((titulo, pos[fid]))
    if not cuts:
        return None
    cuts[0] = (cuts[0][0], 0)  # fragments before the first start belong to module 1
    ends = [c[1] for c in cuts[1:]] + [len(content_ids)]
    return [{"titulo": t[:120], "fragment_ids": content_ids[a:b]} for (t, a), b in zip(cuts, ends)]


def propose(con, course_id: int, sids: list[int] | None = None) -> list[dict]:
    """LLM proposal when there is consent and a key; otherwise one module per source. sids: only these sources."""
    c = con.execute("SELECT * FROM courses WHERE id=?", (course_id,)).fetchone()
    sids = json.loads(c["source_ids"]) if sids is None else sids
    if not sids:
        return []
    q = ",".join("?" * len(sids))
    frags = con.execute(f"SELECT f.*, s.consent_external, s.filename FROM fragments f JOIN sources s "
                        f"ON s.id=f.source_id WHERE f.source_id IN ({q}) ORDER BY f.source_id, f.page, f.id",
                        sids).fetchall()
    content = [f for f in frags if f["kind"] in ("text", "transcript", "note")]
    mods = None
    if content and all(f["consent_external"] for f in frags) and config.secret("OPENROUTER_API_KEY"):
        try:
            r = llm.chat(con, "modulos", [{"role": "user", "content":
                "Divide este material en 3 a 8 módulos de estudio, siguiendo el orden del material. Para cada "
                "módulo da un título corto en español y en 'desde' el id del fragmento [F<id>] donde empieza; "
                "el módulo sigue hasta donde empieza el próximo.\n\n" + material_prompt(content, [])}],
                json_schema=PROPOSAL_SCHEMA)
            mods = split_at([f["id"] for f in content], [(m["titulo"], m["desde"]) for m in r["json"]["modules"]])
        except (llm.LLMError, llm.LLMUnavailable, KeyError, TypeError):  # incl. malformed model JSON
            mods = None
    if mods is None:
        by_src = {}
        for f in content:
            by_src.setdefault(f["filename"], []).append(f["id"])
        mods = [{"titulo": name.rsplit(".", 1)[0], "fragment_ids": ids} for name, ids in by_src.items()]
    # Marks follow the text they cover.
    for m in mods:
        ids = m["fragment_ids"]
        if ids:
            q = ",".join("?" * len(ids))
            m["fragment_ids"] = ids + [r[0] for r in con.execute(
                f"SELECT DISTINCT mark_id FROM mark_targets WHERE fragment_id IN ({q})", ids)]
    # Marks with no anchor (margin notes, sticky comments) go to the module holding text from their page.
    placed = {i for m in mods for i in m["fragment_ids"]}
    for f in frags:
        if f["kind"] in MARK_KINDS and f["id"] not in placed:
            page = {x["id"] for x in content if x["source_id"] == f["source_id"] and x["page"] == f["page"]}
            home = next((m for m in mods if page & set(m["fragment_ids"])), None)
            if home:
                home["fragment_ids"].append(f["id"])
    return mods


# ---------- citations (2 steps) ----------
SUMMARY_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["oraciones"],
                  "properties": {"oraciones": {"type": "array", "items": {
                      "type": "object", "additionalProperties": False, "required": ["texto", "titulo", "citas"],
                      "properties": {"texto": {"type": "string"}, "titulo": {"type": "boolean"},
                                     "citas": {"type": "array", "items": {
                                         "type": "object", "additionalProperties": False,
                                         "required": ["fragment_id", "cita"],
                                         "properties": {"fragment_id": {"type": "integer"},
                                                        "cita": {"type": "string"}}}}}}}}}
JUDGE_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["veredictos"],
                "properties": {"veredictos": {"type": "array", "items": {"type": "string",
                                                                         "enum": ["si", "no", "parcial"]}}}}


def verify_citations(con, oraciones: list, frag_text: dict) -> list:
    """Step 1: the quote must exist in fragments.text (no LLM). Step 2: a different lab judges support."""
    citas, to_judge = [], []
    for i, o in enumerate(oraciones):
        found = []  # a sentence is judged once against ALL its quotes: one quote alone only "partly" supports it
        for c in o.get("citas", []):
            text = frag_text.get(c["fragment_id"])
            span = None
            if text is not None:
                k = text.find(c["cita"])
                span = (k, k + len(c["cita"])) if k >= 0 and c["cita"] else locate(text, c["cita"])
            item = {"fragment_id": c["fragment_id"], "inicio": span[0] if span else None,
                    "fin": span[1] if span else None, "verificada": "no", "oracion": i}
            citas.append(item)
            if span:
                found.append((item, text[span[0]:span[1]]))
        if found:
            to_judge.append(([it for it, _ in found], o["texto"], " […] ".join(q for _, q in found)))
    if to_judge:
        listing = "\n".join(f"{n + 1}. AFIRMACIÓN: {a}\n   FUENTE: {llm.wrap_doc(src)}"
                            for n, (_, a, src) in enumerate(to_judge))
        r = llm.chat(con, "juez_citas", [{"role": "user", "content":
            "Para cada par, ¿la FUENTE respalda la AFIRMACIÓN? Responde 'si', 'no' o 'parcial', en orden, "
            f"exactamente {len(to_judge)} veredictos.\n\n{listing}"}], json_schema=JUDGE_SCHEMA)
        v = r["json"]["veredictos"]
        for n, (items, _, _) in enumerate(to_judge):
            for item in items:
                item["verificada"] = v[n] if n < len(v) else "no"
    return citas


# ---------- artifacts ----------
def _render_summary(oraciones) -> str:
    """[^N] after each sentence, N = 1-based position in `citas` (built in the same order by verify_citations)."""
    out, n = [], 0
    for o in oraciones:
        t = safe_md(re.sub(r"\[\^\d+\]", "", o["texto"]).strip())  # a model-written marker would point at the wrong cita
        k = len(o.get("citas", []))
        t += "".join(f"[^{n + i + 1}]" for i in range(k))
        n += k
        out.append(f"\n## {t}\n" if o.get("titulo") else t)
    return re.sub(r"\n{3,}", "\n\n", " ".join(out)).strip()


RESUMEN_PROMPT = (
    "Escribe un resumen de estudio en español rioplatense, claro y fiel, de este material. Devuelve oraciones; "
    "marca con titulo=true las que son títulos de sección. Cada oración no-título debe citar al menos un "
    "fragmento [F<id>] con 'cita' = texto COPIADO LITERALMENTE del fragmento que la respalda. "
    "No agregues nada que no esté en el material.")
# An invented example is not literally in the material: only the concept sentence cites (and is judged);
# example sentences go uncited, so the judge never flags a correct example as unsupported.
EJEMPLOS_PROMPT = (
    "Para cada concepto clave de este material (3 a 6), escribe en español rioplatense: una oración título "
    "(titulo=true) con el nombre del concepto; UNA oración que diga qué es según el material, citando el "
    "fragmento [F<id>] con 'cita' = texto COPIADO LITERALMENTE; y después 1 o 2 oraciones SIN citas (citas=[]) "
    "que empiecen con 'Ejemplo:' o 'Cómo aplicarlo:', con un caso concreto, cotidiano y aplicable, con números o "
    "detalles visibles si el tema lo permite. El ejemplo aplica el concepto tal como lo define el material.")


def gen_resumen(con, frags, marks, prompt=RESUMEN_PROMPT):
    r = llm.chat(con, "resumen", [{"role": "user", "content": prompt + "\n\n" + material_prompt(frags, marks)}],
                 json_schema=SUMMARY_SCHEMA)
    oraciones = r["json"]["oraciones"]
    citas = verify_citations(con, oraciones, {f["id"]: f["text"] for f in frags})
    return {"markdown": _render_summary(oraciones)}, citas


def gen_mapa(con, frags, marks):
    r = llm.chat(con, "resumen", [{"role": "user", "content":
        "Haz un mapa mental en Markdown (un '# ' raíz y listas anidadas con '-') de este material, en español, "
        "conceptos cortos. Solo el Markdown.\n\n" + material_prompt(frags, marks)}])
    return {"markdown": safe_md(_strip_fence(r["text"]))}, []


def gen_diagrama(con, frags, marks):
    r = llm.chat(con, "resumen", [{"role": "user", "content":
        "Haz un diagrama Mermaid (flowchart TD) con el proceso o la estructura principal de este material. "
        "Etiquetas cortas en español entre comillas. Solo el código Mermaid, sin explicación.\n\n"
        + material_prompt(frags, marks)}])
    return {"mermaid": _strip_fence(r["text"])}, []


def _strip_fence(s: str) -> str:
    return re.sub(r"^```\w*\n|\n?```$", "", s.strip()).strip()


EXAM_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["mc", "oral", "razonamiento"],
               "properties": {
                   "mc": {"type": "array", "items": {"type": "object", "additionalProperties": False,
                          "required": ["enunciado", "opciones", "correcta", "explicacion", "fragment_id"],
                          "properties": {"enunciado": {"type": "string"},
                                         "opciones": {"type": "array", "items": {"type": "string"}},
                                         "correcta": {"type": "integer"}, "explicacion": {"type": "string"},
                                         "fragment_id": {"type": "integer"}}}},
                   **{k: {"type": "array", "items": {"type": "object", "additionalProperties": False,
                          "required": ["enunciado", "rubrica", "fragment_id"],
                          "properties": {"enunciado": {"type": "string"}, "rubrica": {"type": "string"},
                                         "fragment_id": {"type": "integer"}}}}
                      for k in ("oral", "razonamiento")}}}


def gen_examen(con, module_id, frags, marks):
    r = llm.chat(con, "preguntas", [{"role": "user", "content":
        "Crea un examen sobre este material: 10 preguntas de opción múltiple (4 opciones, 'correcta' = índice 0-3, "
        "una explicación breve), 2 preguntas orales y 1 de razonamiento, con rúbrica. Cada pregunta indica el "
        "fragment_id [F<id>] en que se basa. Prioriza lo que el alumno marcó. En español.\n\n"
        + material_prompt(frags, marks)}], json_schema=EXAM_SCHEMA)
    valid = {f["id"] for f in frags}
    with db.tx(con):
        con.execute("DELETE FROM items WHERE module_id=?", (module_id,))
        for tipo in ("mc", "oral", "razonamiento"):
            for it in r["json"][tipo]:
                if tipo == "mc" and not (len(it["opciones"]) >= 2 and 0 <= it["correcta"] < len(it["opciones"])):
                    continue  # malformed key: drop rather than grade against garbage
                fid = it.get("fragment_id") if it.get("fragment_id") in valid else None
                con.execute("INSERT INTO items(module_id, tipo, payload, fragment_id) VALUES (?,?,?,?)",
                            (module_id, tipo, json.dumps(it, ensure_ascii=False), fid))
    n = con.execute("SELECT COUNT(*) FROM items WHERE module_id=?", (module_id,)).fetchone()[0]
    return {"items": n}, []


def mas_preguntas(con, module_id: int, n: int = 5) -> list[int]:
    """Appends n new multiple-choice items (never through gen_examen, which replaces the module's items)."""
    _, frags, marks = module_material(con, module_id)
    if not frags:
        raise ValueError("el módulo no tiene fragmentos")
    require_consent(frags)
    ya = [json.loads(r[0])["enunciado"] for r in con.execute("SELECT payload FROM items WHERE module_id=?", (module_id,))]
    r = llm.chat(con, "preguntas", [{"role": "user", "content":
        f"Crea {n} preguntas NUEVAS de opción múltiple sobre este material (4 opciones, 'correcta' = índice 0-3, "
        "una explicación breve). Deja 'oral' y 'razonamiento' vacíos. Cada pregunta indica el fragment_id "
        "[F<id>] en que se basa. Prioriza lo que el alumno marcó. En español. No repitas ni reformules estas, "
        "que el alumno ya tiene:\n" + "\n".join(f"- {e}" for e in ya) + "\n\n" + material_prompt(frags, marks)}],
        json_schema=EXAM_SCHEMA)
    valid = {f["id"] for f in frags}
    ids = []
    with db.tx(con):
        for it in r["json"]["mc"][:n]:
            if len(it["opciones"]) >= 2 and 0 <= it["correcta"] < len(it["opciones"]):
                ids.append(con.execute("INSERT INTO items(module_id, tipo, payload, fragment_id) VALUES (?,?,?,?)",
                                       (module_id, "mc", json.dumps(it, ensure_ascii=False),
                                        it.get("fragment_id") if it.get("fragment_id") in valid else None)).lastrowid)
    return ids


def audio_path(artifact_id: int):
    return config.DATA / "audio" / f"{artifact_id}.mp3"


def gen_narracion(con, art, frags, marks):
    res = con.execute("SELECT payload FROM artifacts WHERE module_id=? AND tipo='resumen' AND estado='ready'",
                      (art["module_id"],)).fetchone()
    md = json.loads(res["payload"])["markdown"] if res else gen_resumen(con, frags, marks)[0]["markdown"]
    text = re.sub(r"\[\^\d+\]|[#*_`>\-]+", " ", md.replace("&lt;", "<"))  # speak prose, not Markdown or [^N]
    mp3 = tts.synth(con, re.sub(r"\s+", " ", text).strip())
    p = audio_path(art["id"])
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(mp3)
    return {"audio_url": f"/api/artifacts/{art['id']}/audio"}, []


def artifact_hash(con, module_id: int, tipo: str) -> str:
    m = con.execute("SELECT fragment_ids FROM modules WHERE id=?", (module_id,)).fetchone()
    cfg = config.models()
    task = {"examen": "preguntas"}.get(tipo, "resumen")
    return _hash(tipo, m["fragment_ids"], cfg["tasks"][task]["model"], PROMPT_VERSION, cfg["tts"]["voice_id"])


def run_artifact(con, artifact_id: int):
    art = con.execute("SELECT * FROM artifacts WHERE id=?", (artifact_id,)).fetchone()
    if not art:
        return  # deleted while queued
    with db.tx(con):
        con.execute("UPDATE artifacts SET estado='running', error=NULL WHERE id=?", (artifact_id,))
        db.emit(con, "artifact", artifact_id, "running")
    spent0 = llm.spent_usd(con)
    try:
        _, frags, marks = module_material(con, art["module_id"])
        if not frags:
            raise ValueError("el módulo no tiene fragmentos")
        require_consent(frags)
        tipo = art["tipo"]
        if tipo == "resumen":
            payload, citas = gen_resumen(con, frags, marks)
        elif tipo == "ejemplos":
            payload, citas = gen_resumen(con, frags, marks, EJEMPLOS_PROMPT)
        elif tipo == "mapa":
            payload, citas = gen_mapa(con, frags, marks)
        elif tipo == "diagrama":
            payload, citas = gen_diagrama(con, frags, marks)
        elif tipo == "examen":
            payload, citas = gen_examen(con, art["module_id"], frags, marks)
        else:
            payload, citas = gen_narracion(con, art, frags, marks)
    except Exception as e:  # any failure (incl. malformed model JSON) must not leave it 'running'
        with db.tx(con):
            con.execute("UPDATE artifacts SET estado='error', error=? WHERE id=?",
                        (f"{type(e).__name__}: {e}"[:500] if not isinstance(e, (llm.LLMError, llm.LLMUnavailable,
                         tts.TTSUnavailable, NoConsent, ValueError)) else str(e)[:500], artifact_id))
            db.emit(con, "artifact", artifact_id, "error")
        return
    with db.tx(con):
        con.execute("UPDATE artifacts SET estado='ready', payload=?, citas=?, costo_usd=? WHERE id=?",
                    (json.dumps(payload, ensure_ascii=False), json.dumps(citas),
                     llm.spent_usd(con) - spent0, artifact_id))
        db.emit(con, "artifact", artifact_id, "ready")


# ---------- grading ----------
GRADE_SCHEMA = {"type": "object", "additionalProperties": False,
                "required": ["puntaje", "feedback", "criterios", "nivel"],
                "properties": {"puntaje": {"type": "number"}, "feedback": {"type": "string"},
                               "criterios": {"type": "array", "items": {
                                   "type": "object", "additionalProperties": False,
                                   "required": ["nombre", "estado", "evidencia"],
                                   "properties": {"nombre": {"type": "string"},
                                                  "estado": {"type": "string", "enum": ["cumple", "parcial", "falta"]},
                                                  "evidencia": {"type": "string"}}}},
                               "nivel": {"type": "string", "enum": ["por_reforzar", "en_camino", "solido"]}}}


def grade_open(con, item, answer_text: str) -> dict:
    p = json.loads(item["payload"])
    frag = con.execute("SELECT f.text, s.consent_external FROM fragments f JOIN sources s ON s.id=f.source_id "
                       "WHERE f.id=?", (item["fragment_id"],)).fetchone() if item["fragment_id"] else None
    if frag and not frag["consent_external"]:
        raise NoConsent("la fuente de esta pregunta no tiene consentimiento externo")
    r = llm.chat(con, "oral", [{"role": "user", "content":
        f"Corrige la respuesta de un alumno. Pregunta: {p['enunciado']}\nRúbrica: {p['rubrica']}\n"
        f"Material de referencia: {llm.wrap_doc(frag['text'] if frag else '')}\n"
        f"Respuesta del alumno: {llm.wrap_doc(answer_text)}\n"
        "Devuelve puntaje de 0 a 10, feedback breve y concreto en español, un criterio por cada punto de la "
        "rúbrica (cumple, parcial o falta, con la evidencia de la respuesta) y el nivel global."}],
        json_schema=GRADE_SCHEMA)
    j = r["json"]
    out = {"puntaje": max(0.0, min(10.0, float(j["puntaje"]))) / 10, "feedback": j["feedback"]}  # contract: 0..1
    crit = [{**c, "fragment_id": item["fragment_id"]} for c in j.get("criterios") or []
            if isinstance(c, dict) and c.get("estado") in ("cumple", "parcial", "falta")]
    if crit:
        out["criterios"] = crit
    if item["tipo"] == "razonamiento" and j.get("nivel") in ("por_reforzar", "en_camino", "solido"):
        out["nivel"] = j["nivel"]
    return out
