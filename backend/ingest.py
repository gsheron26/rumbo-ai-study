"""M0: ingest a folder into SQLite and write reporte.html.

    backend/.venv/Scripts/python -I backend/ingest.py <carpeta> [--db data/m0.sqlite]
        [--report data/reporte.html] [--allow-external] [--text-engine auto|docling|plumber]

--allow-external = consent to send images/handwriting to OpenRouter (needs OPENROUTER_API_KEY in .env).
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I drops the script dir from sys.path

import argparse  # noqa: E402
import json  # noqa: E402

from estudio import config, db, ingest, report  # noqa: E402


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("carpeta", type=Path)
    ap.add_argument("--db", type=Path, default=config.DATA / "m0.sqlite")
    ap.add_argument("--report", type=Path, default=config.DATA / "reporte.html")
    ap.add_argument("--allow-external", action="store_true")
    ap.add_argument("--text-engine", default="auto", choices=["auto", "docling", "plumber"])
    a = ap.parse_args(argv)
    ingest.PDF_TEXT_ENGINE = a.text_engine
    con = db.connect(a.db)
    files = sorted(p for p in a.carpeta.rglob("*") if p.is_file())
    for p in files:
        name = str(p.relative_to(a.carpeta))
        old = con.execute("SELECT id FROM sources WHERE filename=?", (name,)).fetchone()
        if old:  # re-run replaces this source's fragments instead of duplicating it
            with db.tx(con):
                con.execute("DELETE FROM sources WHERE id=?", (old["id"],))
        sid = ingest.add_source(con, p, filename=name, consent=a.allow_external)
        if sid is None:
            print(f"  omitido (tipo no soportado): {p.name}")
            continue
        ingest.run(con, sid)
        s = con.execute("SELECT status, error, meta FROM sources WHERE id=?", (sid,)).fetchone()
        n = con.execute("SELECT COUNT(*) FROM fragments WHERE source_id=? AND kind NOT IN "
                        "('text','transcript','note')", (sid,)).fetchone()[0]
        meta = json.loads(s["meta"] or "{}")
        extra = (f"rama={meta.get('branch')} nativas={meta.get('native_annots') or 'ninguna'}"
                 if p.suffix.lower() == ".pdf" else s["meta"][:160])
        print(f"  {p.name}: {s['status']} - {n} marcas - {s['error'] or extra}")
    report.build(con, a.report)
    print(f"reporte: {a.report}")


if __name__ == "__main__":
    main()
