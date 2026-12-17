"""Flujo por personas (contract v0.2): course config, Hoy, plan modes, priority, Ejemplos, continuous material."""
import json
import re
from datetime import date, timedelta

from estudio import config, db, plan
from test_api import by_task, client, drain, upload  # noqa: F401  (client is a fixture)

MODELS = ("anthropic/claude-haiku-5.5", "deepseek/deepseek-v4.1-flash")


def _two_modules(client, fx, **cfg):
    """nativo.pdf split in 2 modules: 'Luz' (first 3 text fragments) and 'Calvin' (the rest)."""
    d, _ = fx
    s = upload(client, d / "nativo.pdf")
    drain()
    cid = client.post("/api/courses", json={"titulo": "Bio", "source_ids": [s["id"]], "formatos": ["resumen"],
                                            **cfg}).json()["id"]
    text = [f["id"] for f in client.get(f"/api/sources/{s['id']}/fragments?kind=text").json()]
    mods = client.put(f"/api/courses/{cid}/modules", json=[
        {"orden": 1, "titulo": "Luz y estomas", "fragment_ids": text[:3]},
        {"orden": 2, "titulo": "Ciclo de Calvin", "fragment_ids": text[3:]}]).json()
    return s, cid, mods, text


def _exam_answers(text):
    def preguntas(body):
        fid = int(re.search(r"\[F(\d+)\]", body["messages"][-1]["content"])[1])  # a fragment of this module
        return json.dumps({"mc": [{"enunciado": f"Pregunta {fid}", "opciones": ["bien", "mal"], "correcta": 0,
                                   "explicacion": "", "fragment_id": fid}], "oral": [], "razonamiento": []})
    return {MODELS[0]: by_task({"preguntas": preguntas})}


def test_v1_database_migrates_to_ejemplos_and_config(data):
    v1 = db.SCHEMA.replace(",'ejemplos'", "").replace(",\n  config TEXT NOT NULL DEFAULT '{}'", "")
    path = data / "v1.sqlite"
    path.parent.mkdir(parents=True, exist_ok=True)
    import sqlite3
    raw = sqlite3.connect(path)
    raw.executescript(v1 + "PRAGMA user_version=1;")
    raw.execute("INSERT INTO courses(titulo) VALUES ('viejo')")
    raw.execute("INSERT INTO modules(course_id, orden, titulo) VALUES (1, 1, 'm')")
    raw.execute("INSERT INTO artifacts(module_id, tipo, estado) VALUES (1, 'resumen', 'ready')")
    raw.commit()
    raw.close()
    con = db.connect(path)
    assert con.execute("PRAGMA user_version").fetchone()[0] == db.SCHEMA_VERSION
    con.execute("INSERT INTO artifacts(module_id, tipo) VALUES (1, 'ejemplos')")
    assert [r[0] for r in con.execute("SELECT tipo FROM artifacts ORDER BY id")] == ["resumen", "ejemplos"]
    assert con.execute("SELECT config FROM courses").fetchone()[0] == "{}"
    con.close()


def test_course_config_list_and_patch(client, fx):
    d, _ = fx
    s = upload(client, d / "aplanado.pdf")
    cid = client.post("/api/courses", json={"titulo": "Vet", "examen_fecha": "2027-03-01", "source_ids": [s["id"]],
                                            "tipo_examen": ["oral"], "minutos_dia": 90, "preferencia": "leer"}).json()["id"]
    c = client.get(f"/api/courses/{cid}").json()
    assert (c["tipo_examen"], c["minutos_dia"], c["preferencia"], c["que_entra"]) == (["oral"], 90, "leer", None)
    assert client.get("/api/courses").json() == [{"id": cid, "titulo": "Vet", "examen_fecha": "2027-03-01"}]
    c = client.patch(f"/api/courses/{cid}", json={"que_entra": "fotosintesis", "examen_fecha": "2027-02-01"}).json()
    assert (c["que_entra"], c["examen_fecha"], c["minutos_dia"]) == ("fotosintesis", "2027-02-01", 90)  # others kept
    assert client.post("/api/courses", json={"titulo": "x", "source_ids": [], "preferencia": "bailar"}).status_code == 422


def test_ejemplos_cites_the_concept_and_leaves_the_example_uncited(client, fx, openrouter):
    s, cid, mods, text = _two_modules(client, fx)
    f0 = client.get(f"/api/fragments/{text[0]}").json()
    openrouter.answers = {m: by_task({
        "resumen": {"oraciones": [
            {"texto": "Fotosíntesis", "titulo": True, "citas": []},
            {"texto": "Convierte luz en energía química.", "titulo": False,
             "citas": [{"fragment_id": f0["id"], "cita": "luz solar en energia quimica"}]},
            {"texto": "Ejemplo: una planta en la ventana crece hacia el sol.", "titulo": False, "citas": []}]},
        "juez_citas": {"veredictos": ["si"]}}) for m in MODELS}
    mid = mods[0]["id"]
    assert client.get(f"/api/modules/{mid}/artifacts/ejemplos").json()["estado"] == "pending"
    drain()
    a = client.get(f"/api/modules/{mid}/artifacts/ejemplos").json()
    assert a["estado"] == "ready", a
    assert "Convierte luz en energía química.[^1]" in a["payload"]["markdown"]
    assert "Ejemplo: una planta" in a["payload"]["markdown"]
    assert [(c["verificada"], c["oracion"]) for c in a["citas"]] == [("si", 1)]
    req = next(r for r in openrouter.requests if r.get("response_format", {}).get("json_schema", {}).get("name") == "resumen")
    assert "Ejemplo:" in req["messages"][-1]["content"]
    judge = next(r for r in openrouter.requests if r.get("response_format", {}).get("json_schema", {}).get("name") == "juez_citas")
    assert judge["messages"][-1]["content"].count("AFIRMACIÓN:") == 1  # the invented example is never judged


def test_hoy_corto_diagnostic_then_only_what_failed_by_priority(client, fx, openrouter):
    today = date.today()
    s, cid, mods, text = _two_modules(client, fx, examen_fecha=(today + timedelta(days=5)).isoformat())
    client.post("/api/notes", json={"pensamiento": "Dicen que toma el ciclo de Calvin seguro", "fecha": "2026-12-01"})
    drain()
    h = client.get(f"/api/courses/{cid}/hoy").json()
    assert h["modo"] == "corto" and h["dias"] == 5 and h["simulacro"] is False
    assert h["diagnostico"] == [m["id"] for m in mods] and h["module_id"] == mods[0]["id"]
    nivel = {m["titulo"]: m for m in h["modulos"]}
    assert nivel["Ciclo de Calvin"]["nivel"] == "alta" and "lo toman" in " ".join(nivel["Ciclo de Calvin"]["senales"])
    assert nivel["Luz y estomas"]["nivel"] != "alta"
    assert h["repaso"] is None and h["retomar"]["propia"] is False

    openrouter.answers = _exam_answers(text)
    for m in mods:
        client.get(f"/api/modules/{m['id']}/items")
    drain()
    luz, calvin = (client.get(f"/api/modules/{m['id']}/items?tipo=mc").json()[0] for m in mods)
    client.post(f"/api/items/{luz['id']}/answer", json={"respuesta": "mal"})  # failed
    client.post(f"/api/items/{calvin['id']}/answer", json={"respuesta": "bien"})
    h = client.get(f"/api/courses/{cid}/hoy").json()
    assert h["diagnostico"] == [] and h["module_id"] == mods[0]["id"]  # only what failed
    client.post(f"/api/items/{luz['id']}/answer", json={"respuesta": "bien"})  # the latest attempt counts
    client.post(f"/api/items/{calvin['id']}/answer", json={"respuesta": "mal"})
    assert client.get(f"/api/courses/{cid}/hoy").json()["module_id"] == mods[1]["id"]

    client.patch(f"/api/courses/{cid}", json={"examen_fecha": (today + timedelta(days=1)).isoformat()})
    assert client.get(f"/api/courses/{cid}/hoy").json()["simulacro"] is True  # last day
    client.post(f"/api/courses/{cid}/sessions", json={"tipo": "simulacro"})
    assert client.get(f"/api/courses/{cid}/hoy").json()["simulacro"] is False  # already done today


def test_hoy_largo_retomar_repaso_and_periodic_simulacro(client, fx, openrouter):
    s, cid, mods, text = _two_modules(client, fx, examen_fecha=(date.today() + timedelta(days=90)).isoformat(),
                                      preferencia="escuchar")
    h = client.get(f"/api/courses/{cid}/hoy").json()
    assert (h["modo"], h["formato"], h["diagnostico"], h["sin_habito"]) == ("largo", "narracion", [], False)
    assert h["retomar"]["texto"] == "Seguís en el módulo 1: Luz y estomas."
    r = client.post(f"/api/courses/{cid}/sessions", json={"module_id": mods[0]["id"], "nota": "Repasar estomas",
                                                           "explicacion": "La luz se vuelve energía."})
    assert r.status_code == 201
    h = client.get(f"/api/courses/{cid}/hoy").json()
    assert h["retomar"] == {"texto": "Repasar estomas", "module_id": mods[0]["id"], "propia": True}
    assert h["module_id"] == mods[1]["id"]  # rotates to the module studied least
    assert client.post(f"/api/courses/{cid}/sessions", json={"module_id": 999}).status_code == 404

    openrouter.answers = _exam_answers(text)
    client.get(f"/api/modules/{mods[0]['id']}/items")
    drain()
    it = client.get(f"/api/modules/{mods[0]['id']}/items").json()[0]
    client.put(f"/api/reviews/{it['id']}", json={"fsrs_state": {"due": "2020-01-01T00:00:00Z", "reps": 1}})
    rep = client.get(f"/api/courses/{cid}/hoy").json()["repaso"]
    assert rep["id"] == it["id"] and rep["fsrs_state"]["reps"] == 1 and "correcta" not in rep

    client.post(f"/api/items/{it['id']}/answer", json={"respuesta": "mal"})  # a simulacro showed it weak
    assert client.get(f"/api/courses/{cid}/hoy").json()["module_id"] == mods[0]["id"]  # comes back first

    con = db.connect(config.db_path())
    con.execute("UPDATE sessions SET created_at=datetime('now','-8 days')")
    assert client.get(f"/api/courses/{cid}/hoy").json()["simulacro"] is True  # weekly in modo largo
    con.close()


def test_hoy_sin_habito_and_que_entra(client, fx):
    s, cid, mods, _ = _two_modules(client, fx, minutos_dia=10, preferencia="ver", que_entra="ciclo de Calvin")
    h = client.get(f"/api/courses/{cid}/hoy").json()
    assert (h["modo"], h["sin_habito"], h["minutos"], h["formato"]) == ("largo", True, 10, "mapa")
    nivel = {m["titulo"]: m["nivel"] for m in h["modulos"]}
    assert nivel == {"Ciclo de Calvin": "alta", "Luz y estomas": "baja"}


def test_add_material_to_existing_course_keeps_modules_and_reviews(client, fx):
    d, _ = fx
    s, cid, mods, text = _two_modules(client, fx)
    con = db.connect(config.db_path())
    con.execute("INSERT INTO items(module_id, tipo, payload) VALUES (?, 'mc', '{}')", (mods[0]["id"],))
    con.execute("INSERT INTO reviews(item_id, fsrs_state) VALUES (1, '{}')")
    s2 = upload(client, d / "aplanado.pdf")
    drain()
    c = client.post(f"/api/courses/{cid}/sources", json={"source_ids": [s2["id"], s["id"]]}).json()
    assert c["source_ids"] == [s["id"], s2["id"]]
    assert [m["id"] for m in c["modules"][:2]] == [m["id"] for m in mods]  # untouched
    assert c["modules"][2]["titulo"] == "aplanado" and c["modules"][2]["orden"] == 3 and c["modules"][2]["fragment_ids"]
    assert con.execute("SELECT COUNT(*) FROM reviews").fetchone()[0] == 1  # FSRS history kept
    again = client.post(f"/api/courses/{cid}/sources", json={"source_ids": [s2["id"]]}).json()
    assert len(again["modules"]) == 3  # idempotent
    assert client.post(f"/api/courses/{cid}/sources", json={"source_ids": [999]}).status_code == 422
    con.close()


def test_priorities_signals():
    mods = [{"id": 1, "titulo": "Glucolisis", "text": "la glucolisis ocurre", "fuentes": 2, "marks": 0},
            {"id": 2, "titulo": "Krebs", "text": "ciclo de krebs", "fuentes": 1, "marks": 0},
            {"id": 3, "titulo": "Membrana", "text": "membrana celular", "fuentes": 1, "marks": 0}]
    p = plan.priorities(mods, ["Juli dice que toma Krebs", "me gusta la membrana"], None)
    assert p[2]["nivel"] == "alta" and p[1]["nivel"] == "media" and p[3]["nivel"] == "baja"
    assert "aparece en 2 fuentes" in p[1]["senales"] and p[3]["senales"] == ["sin señales: estimación neutra"]
    assert plan.priorities([], [], None) == {}
    assert plan.modo(None) == "largo" and plan.modo(7) == "corto" and plan.modo(8) == "medio" and plan.modo(22) == "largo"


def test_consent_after_upload_unblocks_the_course(client, fx):
    """Uploaded without consent (the opt-in is easy to miss): the course says so and can be unblocked."""
    d, _ = fx
    s = upload(client, d / "nativo.pdf", consent=False)
    drain()
    cid = client.post("/api/courses", json={"titulo": "Bio", "source_ids": [s["id"]], "formatos": ["mapa"]}).json()["id"]
    assert client.get(f"/api/courses/{cid}").json()["sin_consentimiento"] is True
    r = client.post(f"/api/courses/{cid}/consent")
    assert r.status_code == 200 and r.json()["sin_consentimiento"] is False
    assert client.post("/api/courses/999/consent").status_code == 404


def test_split_at_contiguous_modules_from_start_ids():
    from estudio.gen import split_at
    ids = [10, 11, 12, 13, 14, 15]
    # out of order, unknown id (99) and a duplicate start: sorted by position, invalid ones dropped
    mods = split_at(ids, [("C", 14), ("B", 12), ("X", 99), ("B2", 12), ("A", 11)])
    assert [(m["titulo"], m["fragment_ids"]) for m in mods] == [("A", [10, 11]), ("B", [12, 13]), ("C", [14, 15])]
    assert split_at(ids, [("X", 99)]) is None


def test_more_questions_are_appended_and_answered_ones_are_marked(client, fx, openrouter):
    s, cid, mods, text = _two_modules(client, fx)
    mid = mods[0]["id"]
    openrouter.answers = _exam_answers(text)
    client.get(f"/api/modules/{mid}/items")
    drain()
    first = client.get(f"/api/modules/{mid}/items?tipo=mc").json()
    assert [i["respondida"] for i in first] == [False]
    client.post(f"/api/items/{first[0]['id']}/answer", json={"respuesta": "bien"})
    assert client.get(f"/api/modules/{mid}/items?tipo=mc").json()[0]["respondida"] is True

    r = client.post(f"/api/modules/{mid}/items/more")
    assert r.status_code == 201 and len(r.json()) == 1 and r.json()[0]["respondida"] is False
    assert "Pregunta" in openrouter.requests[-1]["messages"][-1]["content"]  # the model sees what she already has
    after = client.get(f"/api/modules/{mid}/items?tipo=mc").json()
    assert [i["id"] for i in after] == [first[0]["id"], r.json()[0]["id"]] and after[0]["respondida"] is True
    assert client.post("/api/modules/999/items/more").status_code == 404
