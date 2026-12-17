"""M0 exit-gate metrics: detections in SQLite vs a hand-made reference list (§9).

    backend/.venv/Scripts/python -I backend/metrics.py referencia.json [--db data/m0.sqlite]

referencia.json = [{"source": "archivo.pdf", "page": 3, "type": "highlight", "text": "..."}, ...]
  type: highlight|underline|strike|ink|handwriting|comment  -> recall/precision
        ocr  (text = your transcription of that page/image)   -> CER
        asr  (text = your transcription, t_start/t_end in s)  -> WER
A mark is a hit when the type matches and >= 70 % of characters overlap (one-to-one, greedy).
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import argparse  # noqa: E402
import json  # noqa: E402
from difflib import SequenceMatcher  # noqa: E402

from estudio import config, db  # noqa: E402
from estudio.textutil import levenshtein, norm  # noqa: E402

HIT = 0.70
MARK_TYPES = {"highlight", "underline", "strike", "ink", "handwriting", "comment"}


def char_overlap(a: str, b: str) -> float:
    """Shared characters / longer text: a detection that grabs the whole line doesn't 'hit'."""
    a, b = norm(a).lower(), norm(b).lower()
    if not a or not b:
        return 0.0
    m = SequenceMatcher(None, a, b, autojunk=False)
    return sum(x.size for x in m.get_matching_blocks()) / max(len(a), len(b))


def score_marks(detections: list, reference: list) -> dict:
    refs = [r for r in reference if r["type"] in MARK_TYPES]
    sources = {r["source"] for r in refs}
    dets = [d for d in detections if d["source"] in sources and d["type"] in MARK_TYPES]
    pairs = []
    for i, r in enumerate(refs):
        for j, d in enumerate(dets):
            if d["type"] == r["type"] and d["source"] == r["source"] and \
                    (r.get("page") is None or d.get("page") == r["page"]):
                ov = char_overlap(d["text"], r["text"])
                if ov >= HIT:
                    pairs.append((ov, i, j))
    used_r, used_d = set(), set()
    for ov, i, j in sorted(pairs, reverse=True):
        if i not in used_r and j not in used_d:
            used_r.add(i)
            used_d.add(j)
    out = {"recall": len(used_r) / len(refs) if refs else None,
           "precision": len(used_d) / len(dets) if dets else None,
           "ref": len(refs), "detected": len(dets), "hits": len(used_r),
           "missed": [refs[i] for i in range(len(refs)) if i not in used_r],
           "false_positives": [dets[j] for j in range(len(dets)) if j not in used_d], "by_type": {}}
    for t in sorted({r["type"] for r in refs} | {d["type"] for d in dets}):
        rt = [i for i, r in enumerate(refs) if r["type"] == t]
        dt = [j for j, d in enumerate(dets) if d["type"] == t]
        out["by_type"][t] = {
            "recall": sum(i in used_r for i in rt) / len(rt) if rt else None,
            "precision": sum(j in used_d for j in dt) / len(dt) if dt else None,
            "ref": len(rt), "detected": len(dt)}
    by_origin = {}
    for j, d in enumerate(dets):
        o = by_origin.setdefault(d["origin"], {"detected": 0, "hits": 0})
        o["detected"] += 1
        o["hits"] += j in used_d
    out["by_origin"] = by_origin
    return out


def cer(hyp: str, ref: str) -> float:
    ref, hyp = norm(ref), norm(hyp)
    return levenshtein(hyp, ref) / max(len(ref), 1)


def wer(hyp: str, ref: str) -> float:
    r, h = norm(ref).lower().split(), norm(hyp).lower().split()
    return levenshtein(h, r) / max(len(r), 1)


def load_detections(con) -> list:
    return [dict(r) for r in con.execute(
        "SELECT s.filename AS source, f.page, f.kind AS type, f.text, f.origin, f.t_start, f.t_end "
        "FROM fragments f JOIN sources s ON s.id=f.source_id")]


def evaluate(con, reference: list) -> dict:
    dets = load_detections(con)
    res = {"marks": score_marks(dets, reference), "ocr": [], "asr": []}
    for r in reference:
        if r["type"] == "ocr":
            hyp = " ".join(d["text"] for d in dets if d["source"] == r["source"] and d["origin"] == "vlm"
                           and (r.get("page") is None or d["page"] == r["page"]))
            res["ocr"].append({"source": r["source"], "page": r.get("page"), "cer": round(cer(hyp, r["text"]), 4)})
        elif r["type"] == "asr":
            hyp = " ".join(d["text"] for d in dets if d["source"] == r["source"] and d["type"] == "transcript"
                           and d["t_end"] > r.get("t_start", 0) and d["t_start"] < r.get("t_end", 1e9))
            res["asr"].append({"source": r["source"], "wer": round(wer(hyp, r["text"]), 4)})
    return res


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("referencia", type=Path)
    ap.add_argument("--db", type=Path, default=config.DATA / "m0.sqlite")
    a = ap.parse_args(argv)
    sys.stdout.reconfigure(errors="replace")  # Windows console codepage
    res = evaluate(db.connect(a.db), json.loads(a.referencia.read_text(encoding="utf-8")))
    m = res["marks"]
    pct = lambda v: "—" if v is None else f"{v:.0%}"  # noqa: E731
    print(f"Marcas: recall {pct(m['recall'])} · precisión {pct(m['precision'])} "
          f"({m['hits']}/{m['ref']} de referencia, {m['detected']} detectadas)")
    for t, v in m["by_type"].items():
        print(f"  {t:12} recall {pct(v['recall']):>5} precisión {pct(v['precision']):>5} "
              f"(ref {v['ref']}, det {v['detected']})")
    for o, v in m["by_origin"].items():
        print(f"  origen {o:12} {v['hits']}/{v['detected']} detecciones correctas")
    for x in res["ocr"]:
        print(f"  CER {x['source']} p{x['page']}: {x['cer']:.1%}")
    for x in res["asr"]:
        print(f"  WER {x['source']}: {x['wer']:.1%}")
    print(json.dumps({k: v for k, v in m.items() if k in ("missed", "false_positives")}, ensure_ascii=False, indent=1))
    return res


if __name__ == "__main__":
    main()
