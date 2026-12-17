"""reporte.html: every PDF page rendered with detected marks overlaid. All user text escaped."""
import base64
import io
import json
from html import escape

COLORS = {"highlight": "#f5c400", "underline": "#1e6bff", "strike": "#e0245e", "ink": "#9b30ff",
          "handwriting": "#00a67e", "comment": "#ff7a00"}
SCALE = 1.5


def _page_png(pdoc, i):
    buf = io.BytesIO()
    pdoc[i].render(scale=SCALE, draw_annots=True).to_pil().convert("RGB").save(buf, "PNG", optimize=True)
    return base64.b64encode(buf.getvalue()).decode()


def _marks_table(marks):
    rows = "".join(
        f"<tr><td><span class=k style='background:{COLORS.get(m['kind'], '#888')}'>{escape(m['kind'])}</span></td>"
        f"<td>{m['page'] or ''}</td><td>{escape(m['origin'])}</td><td>{m['confidence'] if m['confidence'] is not None else ''}</td>"
        f"<td>{escape(m['text'] or '')}</td><td>{m['targets']}</td></tr>" for m in marks)
    return ("<table><tr><th>tipo</th><th>pág</th><th>origen</th><th>conf.</th><th>texto</th>"
            f"<th>anclas</th></tr>{rows}</table>")


def build(con, out_path):
    import pypdfium2 as pdfium
    parts = []
    for s in con.execute("SELECT * FROM sources ORDER BY id"):
        meta = json.loads(s["meta"] or "{}")
        marks = [dict(r) for r in con.execute(
            "SELECT f.*, (SELECT COUNT(*) FROM mark_targets t WHERE t.mark_id=f.id) AS targets "
            "FROM fragments f WHERE source_id=? AND kind NOT IN ('text','transcript','note') ORDER BY page, id",
            (s["id"],))]
        branch = meta.get("branch", "—")
        native = meta.get("native_annots")
        verdict = ""
        if s["kind"] == "pdf":
            verdict = (f"<p class=v><b>Rama de marcas:</b> {escape(str(branch))} · anotaciones nativas: "
                       f"{escape(json.dumps(native, ensure_ascii=False)) if native else 'ninguna'} · "
                       f"motor de texto: {escape(str(meta.get('text_engine')))} · VLM: {escape(str(meta.get('vlm')))}</p>")
        parts.append(f"<section><h2>{escape(s['filename'])} <small>({escape(s['kind'])}, {escape(s['status'])})"
                     f"</small></h2>{verdict}"
                     + (f"<p class=err>{escape(s['error'])}</p>" if s["error"] else "")
                     + f"<details><summary>meta</summary><pre>{escape(json.dumps(meta, ensure_ascii=False, indent=1))}</pre></details>"
                     + _marks_table(marks))
        if s["kind"] == "pdf" and s["status"] == "ready":
            pdoc = pdfium.PdfDocument(s["path"])
            try:
                for i in range(len(pdoc)):
                    w, h = pdoc[i].get_size()
                    boxes = "".join(
                        f"<div class=m title='{escape(m['kind'])}: {escape(m['text'] or '')}' style='left:{b[0]*SCALE:.0f}px;"
                        f"top:{b[1]*SCALE:.0f}px;width:{(b[2]-b[0])*SCALE:.0f}px;height:{(b[3]-b[1])*SCALE:.0f}px;"
                        f"border-color:{COLORS.get(m['kind'], '#888')}'><span>{escape(m['kind'])}</span></div>"
                        for m in marks if m["page"] == i + 1 and m["bbox"]
                        for b in [json.loads(m["bbox"])])
                    parts.append(f"<div class=pg style='width:{w*SCALE:.0f}px;height:{h*SCALE:.0f}px'>"
                                 f"<img src='data:image/png;base64,{_page_png(pdoc, i)}'>{boxes}</div>")
            finally:
                pdoc.close()
        texts = con.execute("SELECT page, origin, confidence, text FROM fragments WHERE source_id=? "
                            "AND kind IN ('text','transcript','note') ORDER BY id", (s["id"],)).fetchall()
        parts.append("<details><summary>texto extraído ({})</summary><pre>{}</pre></details></section>".format(
            len(texts), escape("\n".join(f"[p{t['page'] or '-'} {t['origin']} {t['confidence']}] {t['text']}"
                                         for t in texts))))
    html = f"""<!doctype html><html lang=es><meta charset=utf-8>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>Reporte de ingesta</title><style>
body{{font:14px system-ui;margin:24px;background:#fafafa;color:#222}} section{{margin-bottom:48px}}
.pg{{position:relative;margin:12px 0;box-shadow:0 1px 4px #0003;background:#fff}} .pg img{{width:100%;height:100%}}
.m{{position:absolute;border:2px solid;box-sizing:border-box}} .m span{{position:absolute;top:-16px;left:0;font-size:10px;background:#fff}}
table{{border-collapse:collapse;margin:8px 0}} td,th{{border:1px solid #ddd;padding:3px 6px;text-align:left;vertical-align:top}}
.k{{padding:1px 6px;border-radius:3px;color:#000}} .v{{background:#eef;padding:6px}} .err{{color:#b00}}
pre{{white-space:pre-wrap;max-height:400px;overflow:auto;background:#fff;padding:8px}}
</style><h1>Reporte de ingesta</h1>{''.join(parts)}</html>"""
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(html)
