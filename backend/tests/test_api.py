import json

import httpx
import pytest
from fastapi.testclient import TestClient

from estudio import api, config, db, gen, jobs, tts
import worker  # noqa: F401  (registers job handlers)


@pytest.fixture
def client(data):
    return TestClient(api.app)


def drain(n=20):
    con = db.connect(config.db_path())
    while n and jobs.run_one(con):
        n -= 1
    con.close()


def upload(client, path, consent=True):
    with open(path, "rb") as f:
        r = client.post("/api/sources", files={"file": (path.name, f)},
                        data={"consent_external": str(consent).lower()})
    assert r.status_code == 201, r.text
    return r.json()


def by_task(answers):
    """Fake OpenRouter answers keyed by task (json_schema name) or 'text' for free-text tasks."""
    def ans(body):
        rf = body.get("response_format")
        key = rf["json_schema"]["name"] if rf else "text"
        a = answers.get(key, {})
        return a(body) if callable(a) else (a if isinstance(a, str) else json.dumps(a))
    return ans


def test_upload_ingest_fragments_and_file(client, fx):
    d, _ = fx
    s = upload(client, d / "nativo.pdf")
    assert s["kind"] == "pdf" and s["status"] == "queued"
    drain()
    src = client.get("/api/sources").json()[0]
    assert src["status"] == "ready" and src["marks_count"] == 8
    hl = client.get(f"/api/sources/{s['id']}/fragments?kind=highlight").json()
    assert {h["text"] for h in hl} == {"luz solar", "estomas. El oxigeno se libera"}
    assert len(hl[0]["bbox"]) == 4 and hl[0]["origin"] == "annotation"
    f = client.get(f"/api/sources/{s['id']}/file")
    assert f.status_code == 200 and f.content.startswith(b"%PDF")
    r = client.patch(f"/api/fragments/{hl[0]['id']}", json={"confirmed_by_user": True})
    assert r.json()["confirmed_by_user"] is True


def test_upload_limits(client, fx, monkeypatch, tmp_path):
    bad = tmp_path / "x.exe"
    bad.write_bytes(b"MZ")
    with open(bad, "rb") as f:
        assert client.post("/api/sources", files={"file": ("x.exe", f)}).status_code == 415
    fake = tmp_path / "fake.pdf"
    fake.write_bytes(b"not a pdf")
    with open(fake, "rb") as f:
        assert client.post("/api/sources", files={"file": ("fake.pdf", f)}).status_code == 415
    monkeypatch.setitem(config.models()["limits"], "max_upload_mb", 0)
    d, _ = fx
    with open(d / "nativo.pdf", "rb") as f:
        assert client.post("/api/sources", files={"file": ("nativo.pdf", f)}).status_code == 413
    monkeypatch.setitem(config.models()["limits"], "max_upload_mb", 200)


def test_cors_only_vite_origin(client):
    ok = client.options("/api/sources", headers={"Origin": "http://127.0.0.1:5173",
                                                  "Access-Control-Request-Method": "GET"})
    assert ok.headers.get("access-control-allow-origin") == "http://127.0.0.1:5173"
    bad = client.options("/api/sources", headers={"Origin": "http://evil.example",
                                                   "Access-Control-Request-Method": "GET"})
    assert "access-control-allow-origin" not in bad.headers


def _course(client, fx, consent=True, name="nativo.pdf"):
    d, _ = fx
    s = upload(client, d / name, consent)
    drain()
    cid = client.post("/api/courses", json={"titulo": "Bio", "source_ids": [s["id"]],
                                            "formatos": ["resumen"]}).json()["id"]
    return s, cid


def test_proposal_fallback_without_key_and_put_modules(client, fx, monkeypatch):
    monkeypatch.setattr(config, "secret", lambda n: None)
    s, cid = _course(client, fx)
    mods = client.post(f"/api/courses/{cid}/proposal").json()["modules"]
    assert len(mods) == 1 and mods[0]["titulo"] == "nativo"
    marks = {f["id"] for f in client.get(f"/api/sources/{s['id']}/fragments?kind=highlight").json()}
    assert marks <= set(mods[0]["fragment_ids"])  # marks travel with their text
    every_mark = {f["id"] for f in client.get(f"/api/sources/{s['id']}/fragments").json() if f["kind"] != "text"}
    assert every_mark <= set(mods[0]["fragment_ids"])  # unanchored margin notes/comments too (by page)
    ids = mods[0]["fragment_ids"]
    out = client.put(f"/api/courses/{cid}/modules", json=[
        {"id": mods[0]["id"], "orden": 1, "titulo": "Luz", "fragment_ids": ids[:3]},
        {"orden": 2, "titulo": "Resto", "fragment_ids": ids[3:]}]).json()
    assert [m["titulo"] for m in out] == ["Luz", "Resto"]
    assert client.get(f"/api/courses/{cid}").json()["modules"][1]["titulo"] == "Resto"
    out = client.put(f"/api/courses/{cid}/modules", json=[{"orden": 1, "titulo": "Todo", "fragment_ids": ids}]).json()
    assert [m["titulo"] for m in out] == ["Todo"]  # no ids sent: old modules are replaced, not kept


def test_summary_with_two_step_citations(client, fx, openrouter):
    s, cid = _course(client, fx)
    frags = client.get(f"/api/sources/{s['id']}/fragments?kind=text").json()
    f0 = frags[0]
    openrouter.answers = {m: by_task({
        "modulos": {"modules": [{"titulo": "Fotosíntesis", "desde": frags[0]["id"]}]},
        "resumen": {"oraciones": [
            {"texto": "Fotosíntesis", "titulo": True, "citas": []},
            {"texto": "Convierte luz en energía química.", "citas": [{"fragment_id": f0["id"], "cita": "luz solar en energia quimica"}]},
            {"texto": "Inventado <b>x</b>.", "citas": [{"fragment_id": f0["id"], "cita": "texto que no existe"}]}]},
        "juez_citas": {"veredictos": ["si"]},
    }) for m in ("anthropic/claude-haiku-5.5", "deepseek/deepseek-v4.1-flash")}
    mid = client.post(f"/api/courses/{cid}/proposal").json()["modules"][0]["id"]
    assert client.get(f"/api/modules/{mid}/artifacts/resumen").json()["estado"] == "pending"
    drain()
    a = client.get(f"/api/modules/{mid}/artifacts/resumen").json()
    assert a["estado"] == "ready", a
    assert "<b>" not in a["payload"]["markdown"] and "## Fotosíntesis" in a["payload"]["markdown"]
    c_ok, c_bad = a["citas"]
    assert c_ok["verificada"] == "si" and f0["text"][c_ok["inicio"]:c_ok["fin"]] == "luz solar en energia quimica"
    assert c_bad["verificada"] == "no" and c_bad["inicio"] is None  # literal step failed: never judged
    judge = [r for r in openrouter.requests if r.get("response_format", {}).get("json_schema", {}).get("name") == "juez_citas"]
    assert len(judge) == 1 and judge[0]["model"].startswith("deepseek/")  # different lab than the writer
    summary_req = next(r for r in openrouter.requests if r.get("response_format", {}).get("json_schema", {}).get("name") == "resumen")
    user = summary_req["messages"][-1]["content"]
    assert "<documento>" in user and "LO QUE EL ALUMNO MARCÓ" in user and "tools" not in summary_req
    usage = client.get("/api/usage").json()
    assert usage["llm_usd"] > 0 and {t["tarea"] for t in usage["por_tarea"]} >= {"modulos", "resumen", "juez_citas"}


def test_no_consent_blocks_external_generation(client, fx, openrouter):
    s, cid = _course(client, fx, consent=False)
    mid = client.post(f"/api/courses/{cid}/proposal").json()["modules"][0]["id"]
    client.get(f"/api/modules/{mid}/artifacts/resumen")
    drain()
    a = client.get(f"/api/modules/{mid}/artifacts/resumen").json()
    assert a["estado"] == "error" and "consentimiento" in a["error"]
    assert openrouter.requests == []  # nothing left the machine


def test_exam_items_answers_reviews(client, fx, openrouter):
    s, cid = _course(client, fx)
    frag = client.get(f"/api/sources/{s['id']}/fragments?kind=text").json()[0]["id"]
    openrouter.answers = {"anthropic/claude-haiku-5.5": by_task({
        "preguntas": {"mc": [{"enunciado": "¿Qué convierte la fotosíntesis?", "opciones": ["luz", "agua", "sal", "aire"],
                              "correcta": 0, "explicacion": "Luz en energía química.", "fragment_id": frag},
                             {"enunciado": "malformada", "opciones": ["a"], "correcta": 5, "explicacion": "", "fragment_id": frag}],
                      "oral": [{"enunciado": "Explica la fase oscura", "rubrica": "estroma", "fragment_id": frag}],
                      "razonamiento": [{"enunciado": "¿Por qué...?", "rubrica": "causa", "fragment_id": 999999}]},
        "oral": {"puntaje": 14, "feedback": "Bien"}})}
    mid = client.post(f"/api/courses/{cid}/proposal").json()["modules"][0]["id"]
    assert client.get(f"/api/modules/{mid}/items").json() == []  # queues the exam
    drain()
    items = client.get(f"/api/modules/{mid}/items").json()
    assert [i["tipo"] for i in items] == ["mc", "oral", "razonamiento"]  # malformed mc dropped
    mc = items[0]
    assert "correcta" not in mc and mc["opciones"][0] == "luz"
    r = client.post(f"/api/items/{mc['id']}/answer", json={"respuesta": 0}).json()
    assert r == {"correcta": True, "feedback": "Luz en energía química.", "respuesta_correcta": "luz",
                 "fragment_id": frag}
    assert client.post(f"/api/items/{mc['id']}/answer", json={"respuesta": "agua"}).json()["correcta"] is False
    rz = client.post(f"/api/items/{items[2]['id']}/answer", json={"respuesta": "porque sí"}).json()
    assert rz["puntaje"] == 1.0 and rz["feedback"] == "Bien"  # 0-10 from the model, clamped, sent as 0..1
    client.put(f"/api/reviews/{mc['id']}", json={"fsrs_state": {"due": "2020-01-01T00:00:00Z", "stability": 1}})
    client.put(f"/api/reviews/{items[1]['id']}", json={"fsrs_state": {"due": "2999-01-01T00:00:00Z"}})
    due = client.get("/api/reviews/due").json()
    assert [r["item_id"] for r in due] == [mc["id"]] and due[0]["fsrs_state"]["stability"] == 1


def test_narration_tts_and_full_delete(client, fx, openrouter, monkeypatch):
    sent = []

    def eleven(req: httpx.Request):
        assert req.headers["xi-api-key"] == "test-key" and "MjtZn5tagxL1RO6w9ER5" in req.url.path
        body = json.loads(req.content)
        assert body["model_id"] == "eleven_multilingual_v2"
        sent.append(body["text"])
        return httpx.Response(200, content=b"ID3fake-mp3")
    monkeypatch.setattr(tts, "TRANSPORT", httpx.MockTransport(eleven))
    s, cid = _course(client, fx)
    f0 = client.get(f"/api/sources/{s['id']}/fragments?kind=text").json()[0]
    openrouter.answers = {m: by_task({
        "resumen": {"oraciones": [{"texto": "La luz se convierte.", "citas": [{"fragment_id": f0["id"], "cita": "luz solar"}]}]},
        "juez_citas": {"veredictos": ["parcial"]}}) for m in ("anthropic/claude-haiku-5.5", "deepseek/deepseek-v4.1-flash")}
    mid = client.post(f"/api/courses/{cid}/proposal").json()["modules"][0]["id"]
    client.get(f"/api/modules/{mid}/artifacts/resumen")
    client.get(f"/api/modules/{mid}/artifacts/narracion")
    drain()
    n = client.get(f"/api/modules/{mid}/artifacts/narracion").json()
    assert n["estado"] == "ready" and sent == ["La luz se convierte."]
    audio = client.get(n["payload"]["audio_url"])
    assert audio.status_code == 200 and audio.content == b"ID3fake-mp3"
    assert client.get("/api/usage").json()["tts_chars"] == len(sent[0])

    con = db.connect(config.db_path())
    blob = con.execute("SELECT path FROM sources WHERE id=?", (s["id"],)).fetchone()["path"]
    assert client.delete(f"/api/sources/{s['id']}").status_code == 204
    for table in ("fragments", "mark_targets", "artifacts", "items"):
        assert con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0, table
    # COUNT(*) on an external-content FTS reads the content table; query the index itself.
    assert con.execute("SELECT COUNT(*) FROM fragments_fts WHERE fragments_fts MATCH 'fotosintesis'").fetchone()[0] == 0
    con.execute("INSERT INTO fragments_fts(fragments_fts, rank) VALUES('integrity-check', 1)")
    assert con.execute("SELECT COUNT(*) FROM jobs WHERE tipo='ingest'").fetchone()[0] == 0
    assert not gen.audio_path(n["id"]).exists() and not __import__("os").path.exists(blob)
    assert json.loads(con.execute("SELECT source_ids FROM courses").fetchone()[0]) == []
    assert client.get(f"/api/sources/{s['id']}/file").status_code == 404


def test_shared_blob_survives_deleting_one_copy(client, fx):
    d, _ = fx
    a, b = upload(client, d / "aplanado.pdf"), upload(client, d / "aplanado.pdf")
    drain()
    client.delete(f"/api/sources/{a['id']}")
    assert client.get(f"/api/sources/{b['id']}/file").status_code == 200


def test_job_lease_expiry_and_retries(con):
    jobs.HANDLERS["boom"] = lambda c, ref: (_ for _ in ()).throw(RuntimeError("x"))
    jid = jobs.enqueue(con, "boom", 1, "h")
    j = jobs.lease(con, now=1000)
    assert j["id"] == jid and j["intentos"] == 1
    assert jobs.lease(con, now=1001) is None  # leased
    assert jobs.lease(con, now=1000 + jobs.LEASE_S + 1)["intentos"] == 2  # lease expired: re-leased
    jobs.lease(con, now=1000 + 3 * jobs.LEASE_S)
    assert jobs.lease(con, now=1000 + 5 * jobs.LEASE_S) is None
    assert con.execute("SELECT estado FROM jobs WHERE id=?", (jid,)).fetchone()[0] == "error"
    jobs.enqueue(con, "boom", 1, "h")  # re-enqueue a failed job
    assert jobs.run_one(con) and con.execute("SELECT estado, error FROM jobs").fetchone()[1] == "RuntimeError: x"


def test_sse_replays_from_last_event_id(client, fx):
    d, _ = fx
    upload(client, d / "aplanado.pdf")
    drain()
    with client.stream("GET", "/api/events", headers={"Last-Event-ID": "0"}) as r:
        events = []
        for line in r.iter_lines():
            if line.startswith("data:"):
                events.append(json.loads(line[5:]))
            if any(e["status"] == "ready" for e in events):
                break
    assert {"tipo": "source", "id": 1, "status": "queued"} in events
    assert any(e["tipo"] == "source" and e["status"] == "ready" for e in events)


def test_contract_v01(client, fx, openrouter):
    """Frontend v0.1: source_id + GET fragment, [^N] markers, module marks, notes, oral transcript, criterios."""
    s, cid = _course(client, fx)
    frags = client.get(f"/api/sources/{s['id']}/fragments").json()
    f0 = next(f for f in frags if f["kind"] == "text")
    assert f0["source_id"] == s["id"] and client.get(f"/api/fragments/{f0['id']}").json() == f0
    assert client.get("/api/fragments/999999").status_code == 404

    openrouter.answers = {m: by_task({
        "resumen": {"oraciones": [
            {"texto": "Fotosíntesis", "titulo": True, "citas": []},
            {"texto": "Usa luz.[^7]", "titulo": False, "citas": [{"fragment_id": f0["id"], "cita": "luz solar"},
                                                                {"fragment_id": f0["id"], "cita": "no existe"}]},
            {"texto": "Libera oxígeno.", "titulo": False, "citas": [{"fragment_id": f0["id"], "cita": "luz solar"}]}]},
        "juez_citas": {"veredictos": ["si", "parcial"]},
        "preguntas": {"mc": [], "oral": [{"enunciado": "Explica", "rubrica": "luz; estomas", "fragment_id": f0["id"]}],
                      "razonamiento": [{"enunciado": "¿Por qué?", "rubrica": "causa", "fragment_id": f0["id"]}]},
        "oral": lambda body: json.dumps({"puntaje": 4, "feedback": "Falta estomas", "nivel": "en_camino",
                                         "criterios": [{"nombre": "luz", "estado": "cumple", "evidencia": "dijo luz"},
                                                       {"nombre": "estomas", "estado": "falta", "evidencia": ""}]}),
    }) for m in ("anthropic/claude-haiku-5.5", "deepseek/deepseek-v4.1-flash")}
    mod = client.post(f"/api/courses/{cid}/proposal").json()["modules"][0]
    mid = mod["id"]
    client.get(f"/api/modules/{mid}/artifacts/resumen")
    drain()
    a = client.get(f"/api/modules/{mid}/artifacts/resumen").json()
    md = a["payload"]["markdown"]
    assert "Usa luz.[^1][^2]" in md and "Libera oxígeno.[^3]" in md and "[^7]" not in md
    assert [c["verificada"] for c in a["citas"]] == ["si", "no", "parcial"]
    judge = [r for r in openrouter.requests if r.get("response_format", {}).get("json_schema", {}).get("name") == "juez_citas"]
    assert judge[-1]["messages"][-1]["content"].count("AFIRMACIÓN:") == 2  # one verdict per sentence, not per quote

    # Retry an artifact in error only when asked.
    con = db.connect(config.db_path())
    con.execute("UPDATE artifacts SET estado='error', error='x' WHERE id=?", (a["id"],))
    assert client.get(f"/api/modules/{mid}/artifacts/resumen").json()["estado"] == "error"
    assert client.get(f"/api/modules/{mid}/artifacts/resumen?reintentar=true").json()["estado"] == "pending"

    # Marks: anchored to the module text even when the module lists only text fragments.
    marks = client.get(f"/api/modules/{mid}/marks").json()
    assert marks and all(m["kind"] != "text" and m["source_id"] == s["id"] for m in marks)
    text_ids = [f["id"] for f in frags if f["kind"] == "text"]
    client.put(f"/api/courses/{cid}/modules", json=[{"id": mid, "orden": 1, "titulo": "T", "fragment_ids": text_ids}])
    assert {m["id"] for m in client.get(f"/api/modules/{mid}/marks").json()} == {m["id"] for m in marks}

    # Oral: corrected transcript as JSON, criterios with the item's fragment; razonamiento gets nivel.
    client.get(f"/api/modules/{mid}/items")
    drain()
    items = {i["tipo"]: i for i in client.get(f"/api/modules/{mid}/items").json()}
    r = client.post(f"/api/items/{items['oral']['id']}/answer", json={"transcripcion": "la luz"}).json()
    assert r["transcripcion"] == "la luz" and r["puntaje"] == 0.4 and "nivel" not in r
    assert [c["estado"] for c in r["criterios"]] == ["cumple", "falta"] and r["criterios"][0]["fragment_id"] == f0["id"]
    assert client.post(f"/api/items/{items['razonamiento']['id']}/answer", json={"respuesta": "x"}).json()["nivel"] == "en_camino"

    # P·C·F note -> a ready 'note' source with one 'note' fragment.
    n = client.post("/api/notes", json={"pensamiento": "La luz importa", "cita": "luz solar", "fuente": "Libro",
                                        "fecha": "2026-12-05", "consent_external": True})
    assert n.status_code == 201 and n.json()["kind"] == "note"
    drain()
    nf = client.get(f"/api/sources/{n.json()['id']}/fragments").json()
    assert [f["kind"] for f in nf] == ["note"] and "«luz solar» — Libro" in nf[0]["text"]
    assert client.post("/api/notes", json={"pensamiento": "  ", "fecha": "2026-12-05"}).status_code == 422
