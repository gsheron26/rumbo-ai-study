"""PDF branch of the ingest: text layer, native annotations, /Ink, flattened marks, scans.

All bboxes are PDF points with a TOP-LEFT origin at the CropBox corner (the contract; it is
what pdf.js and pypdfium2 display). pypdf annotation coordinates are bottom-left user space;
pdfplumber uses its own frame, so both are shifted into the CropBox frame.
"""
import statistics

import numpy as np
import pdfplumber
import pypdf
import pypdfium2 as pdfium

from .textutil import locate

EXTRACTOR = "pdf-0.1"
MARKUP = {"/Highlight": "highlight", "/Underline": "underline", "/Squiggly": "underline",
          "/StrikeOut": "strike"}
ENCLOSURE = {"/Square", "/Circle", "/Polygon", "/PolyLine", "/Line"}
COMMENT = {"/Text", "/FreeText"}
RENDER_SCALE = 2.0


# ---------- geometry ----------
def _hex(c) -> str | None:
    try:
        c = [float(v) for v in c]
    except (TypeError, ValueError):
        return None
    if len(c) == 1:
        c = c * 3
    if len(c) != 3:
        return None
    return "#" + "".join(f"{round(max(0, min(1, v)) * 255):02x}" for v in c)


def _union(boxes):
    return [min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes)]


def _center_in(w, box, pad=0.0):
    cx, cy = (w["x0"] + w["x1"]) / 2, (w["top"] + w["bottom"]) / 2
    return box[0] - pad <= cx <= box[2] + pad and box[1] - pad <= cy <= box[3] + pad


def _overlaps(a, b):
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def _wbox(w):
    return [w["x0"], w["top"], w["x1"], w["bottom"]]


class Page:
    """One page with words in top-left coords and a converter for pypdf user space."""

    def __init__(self, plumber_page, pypdf_page):
        cb = pypdf_page.cropbox  # defaults to the MediaBox
        self.left, self.top_y = float(cb.left), float(cb.top)
        self.width, self.height = float(cb.width), float(cb.height)
        self.rotate = int(pypdf_page.get("/Rotate", 0) or 0)
        self.dx, self.dy = float(plumber_page.cropbox[0]), float(plumber_page.cropbox[1])
        self.words = [self.shift(w) for w in plumber_page.extract_words(use_text_flow=True)]
        self.chars = len(plumber_page.chars)
        hs = [w["bottom"] - w["top"] for w in self.words]
        self.word_h = statistics.median(hs) if hs else 10.0

    def shift(self, o: dict) -> dict:
        """pdfplumber frame -> CropBox top-left frame."""
        return {**o, "x0": o["x0"] - self.dx, "x1": o["x1"] - self.dx,
                "top": o["top"] - self.dy, "bottom": o["bottom"] - self.dy}

    def pt(self, x, y):
        # shortcut: /Rotate is reported but not applied; upgrade if Samsung exports rotated pages.
        return float(x) - self.left, self.top_y - float(y)

    def rect(self, r):
        (x0, y0), (x1, y1) = self.pt(r[0], r[1]), self.pt(r[2], r[3])
        return [min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)]


# ---------- text fragments ----------
def _plumber_lines(pp, page, pno):
    return [{"kind": "text", "page": pno, "bbox": [l["x0"], l["top"], l["x1"], l["bottom"]],
             "text": l["text"], "origin": "text_layer", "confidence": 1.0,
             "extractor_version": f"{EXTRACTOR}+pdfplumber"}
            for l in map(page.shift, pp.extract_text_lines(return_chars=False))]


_converter = None


def _docling_converter():
    """Cached (models load once). OCR off: scans go to the VLM branch with origin=vlm, not text_layer."""
    global _converter
    if _converter is None:
        from docling.datamodel.base_models import InputFormat
        from docling.datamodel.pipeline_options import PdfPipelineOptions
        from docling.document_converter import DocumentConverter, PdfFormatOption
        opts = PdfPipelineOptions(do_ocr=False)
        _converter = DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=opts)})
    return _converter


def _docling_items(path):
    """Docling text items (layout-aware), or None if Docling isn't installed."""
    try:
        conv = _docling_converter()
    except ImportError:
        return None
    doc = conv.convert(str(path)).document
    out = []
    for item, _ in doc.iterate_items():
        text = getattr(item, "text", None)
        if not text or not getattr(item, "prov", None):
            continue
        for prov in item.prov:
            h = doc.pages[prov.page_no].size.height
            b = prov.bbox.to_top_left_origin(page_height=h)
            out.append({"kind": "text", "page": prov.page_no, "bbox": [b.l, b.t, b.r, b.b],
                        "text": text, "origin": "text_layer", "confidence": 1.0,
                        "extractor_version": f"{EXTRACTOR}+docling"})
    return out


# ---------- marks ----------
def _mark(kind, pno, line_boxes, words, page: Page, origin, color=None, conf=1.0, extra=None):
    text = " ".join(w["text"] for w in words)
    f = {"kind": kind, "page": pno, "bbox": _union(line_boxes) if line_boxes else None,
         "text": text, "color": color, "origin": origin, "confidence": conf,
         "extractor_version": EXTRACTOR, "_words": words, "_lines": line_boxes}
    if extra:
        f["locator"] = extra
    return f


def _words_in_lines(page: Page, line_boxes):
    seen, out = set(), []
    for box in line_boxes:
        # shrink vertically so a tall quad doesn't grab the neighbouring line
        h = box[3] - box[1]
        inner = [box[0] - 1, box[1] + h * 0.15, box[2] + 1, box[3] - h * 0.15]
        for i, w in enumerate(page.words):
            if i not in seen and _center_in(w, inner):
                seen.add(i)
                out.append(w)
    return out


def _quads(page: Page, annot):
    qp = annot.get("/QuadPoints")
    if not qp:
        return [page.rect(annot["/Rect"])]
    qp = [float(v) for v in qp]
    boxes = []
    for i in range(0, len(qp) - 7, 8):  # never trust corner order: min/max of the 4 points
        pts = [page.pt(qp[j], qp[j + 1]) for j in range(i, i + 8, 2)]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        boxes.append([min(xs), min(ys), max(xs), max(ys)])
    return boxes


def _ink_marks(page: Page, pno, annot, color):
    """Classify each /Ink stroke against word boxes: underline, strike, highlight, circle or margin note."""
    marks = []
    for stroke in annot.get("/InkList") or []:
        pts = [page.pt(stroke[i], stroke[i + 1]) for i in range(0, len(stroke) - 1, 2)]
        if not pts:
            continue
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        box = [min(xs), min(ys), max(xs), max(ys)]
        w, h, wh = box[2] - box[0], box[3] - box[1], page.word_h
        ymid = statistics.mean(ys)
        horizontal = w > 3 * max(h, 1)
        closed = len(pts) > 4 and abs(xs[0] - xs[-1]) + abs(ys[0] - ys[-1]) < 0.25 * max(w, h)
        hit = [x for x in page.words if x["x1"] > box[0] and x["x0"] < box[2]
               and x["top"] - wh * 0.6 <= ymid <= x["bottom"] + wh * 0.6]
        if horizontal and hit:
            ref = min(hit, key=lambda x: abs((x["top"] + x["bottom"]) / 2 - ymid))
            line = [x for x in hit if abs(x["top"] - ref["top"]) < wh * 0.5]
            rel = (ymid - ref["top"]) / max(ref["bottom"] - ref["top"], 1)
            if h >= 0.5 * wh:
                kind = "highlight"  # thick translucent pen stroke over the words
            elif rel > 0.7:
                kind = "underline"
            elif rel > 0.3:
                kind = "strike"
            else:
                kind = "underline"  # stroke just above/below: most likely an underline of this line
            marks.append(_mark(kind, pno, [_union([_wbox(x) for x in line])], line, page,
                               "annotation", color, 0.8, {"ink": True}))
            continue
        inside = [x for x in page.words if _center_in(x, box)]
        if closed and inside:
            marks.append(_mark("ink", pno, [box], inside, page, "annotation", color, 0.7,
                               {"ink": "circle"}))
        elif not inside:
            m = _mark("handwriting", pno, [box], [], page, "annotation", color, 0.0,
                      {"ink": "margin", "needs_vlm": True})
            marks.append(m)
        else:
            marks.append(_mark("ink", pno, [box], inside, page, "annotation", color, 0.5,
                               {"ink": "free"}))
    return _merge_margin(marks)


def _merge_margin(marks):
    """Handwritten notes come as many strokes: merge nearby margin strokes into one note."""
    notes = [m for m in marks if m["kind"] == "handwriting"]
    rest = [m for m in marks if m["kind"] != "handwriting"]
    merged = []
    for m in notes:
        b = m["bbox"]
        grown = [b[0] - 15, b[1] - 15, b[2] + 15, b[3] + 15]
        for g in merged:
            if _overlaps(grown, g["bbox"]):
                g["bbox"] = _union([g["bbox"], b])
                g["_lines"] = [g["bbox"]]
                break
        else:
            merged.append(m)
    return rest + merged


def _native(page: Page, pno, ppage, report):
    marks = []
    for ref in ppage.get("/Annots") or []:
        a = ref.get_object()
        sub = a.get("/Subtype")
        report["native_annots"][sub] = report["native_annots"].get(sub, 0) + 1
        color = _hex(a.get("/C"))
        if sub in MARKUP:
            lines = _quads(page, a)
            words = _words_in_lines(page, lines)
            m = _mark(MARKUP[sub], pno, lines, words, page, "annotation", color,
                      1.0 if words else 0.3)
            marks.append(m)
            note = a.get("/Contents")
            if note:  # popup note attached to the highlight
                c = _mark("comment", pno, lines, words, page, "annotation", color)
                c["text"], c["_anchor_text"] = str(note), m["text"]
                marks.append(c)
        elif sub == "/Ink":
            marks += _ink_marks(page, pno, a, color)
        elif sub in ENCLOSURE:
            box = page.rect(a["/Rect"])
            words = [w for w in page.words if _center_in(w, box)]
            marks.append(_mark("ink", pno, [box], words, page, "annotation", color, 0.7,
                               {"shape": sub}))
        elif sub in COMMENT and a.get("/Contents"):
            box = page.rect(a["/Rect"])
            c = _mark("comment", pno, [box], [], page, "annotation", color)
            c["text"] = str(a["/Contents"])
            marks.append(c)
    return marks


def render(pdoc, index, scale=RENDER_SCALE, annots=True):
    return pdoc[index].render(scale=scale, draw_annots=annots).to_pil().convert("RGB")


def _flattened(page: Page, pno, img, report):
    """Marks drawn into the page: marker-colour mask ∩ word boxes, ink band under words."""
    a = np.asarray(img).astype(np.int16)
    mx, mn = a.max(axis=2), a.min(axis=2)
    colored = (mx - mn > 40) & (mx > 120)
    dark = mx < 90
    H, W = colored.shape
    s = RENDER_SCALE

    def px(b):
        return (max(0, int(b[0] * s)), max(0, int(b[1] * s)),
                min(W, int(b[2] * s) + 1), min(H, int(b[3] * s) + 1))

    textmask = np.zeros_like(colored)
    for w in page.words:
        x0, y0, x1, y1 = px(_wbox(w))
        textmask[y0:y1, x0:x1] = True

    stray = ((colored | dark) & ~textmask).mean()
    report["pages"][-1]["ink_outside_text"] = round(float(stray), 4)
    if (colored & ~textmask).mean() > 0.25:
        # shortcut: a coloured page background (a cover) is not a highlighter; marks on it are lost too.
        report["pages"][-1]["colored_background"] = True
        return []

    flags = []
    for w in page.words:
        x0, y0, x1, y1 = px(_wbox(w))
        cov = colored[y0:y1, x0:x1].mean() if y1 > y0 and x1 > x0 else 0
        band = px([w["x0"], w["bottom"] + 0.3, w["x1"], w["bottom"] + max(3, page.word_h * 0.35)])
        bx0, by0, bx1, by1 = band
        ink = (colored | dark)[by0:by1, bx0:bx1] & ~textmask[by0:by1, bx0:bx1]
        under = ink.any(axis=0).mean() if ink.size else 0
        if cov > 0.45:
            pix = a[y0:y1, x0:x1][colored[y0:y1, x0:x1]]
            flags.append(("highlight", "#%02x%02x%02x" % tuple(np.median(pix, axis=0).astype(int)), cov))
        elif under > 0.6:
            flags.append(("underline", None, under))
        else:
            flags.append(None)

    marks, run = [], []

    def close():
        if run:
            kind = flags[run[0]][0]
            words = [page.words[i] for i in run]
            lines = {}
            for x in words:
                lines.setdefault(round(x["top"] / max(page.word_h * 0.5, 1)), []).append(_wbox(x))
            conf = float(np.mean([flags[i][2] for i in run]))
            marks.append(_mark(kind, pno, [_union(v) for v in lines.values()], words, page,
                               "color_mask", flags[run[0]][1], round(min(conf, 1.0), 2)))
            run.clear()

    for i, fl in enumerate(flags):
        if fl and run and fl[0] == flags[run[-1]][0]:
            run.append(i)
        else:
            close()
            if fl:
                run.append(i)
    close()
    return marks


def _vector_marks(pp):
    """Diagnostic: coloured vector rects/curves overlapping words (flattened as paths?)."""
    n = 0
    boxes = [_wbox(w) for w in pp.extract_words()]
    for o in pp.rects + pp.curves:
        col = o.get("non_stroking_color") or o.get("stroking_color")
        if col and isinstance(col, (list, tuple)) and len(col) == 3 and max(col) - min(col) > 0.15:
            b = [o["x0"], o["top"], o["x1"], o["bottom"]]
            n += any(_overlaps(b, wb) for wb in boxes)
    return n


# ---------- anchoring ----------
def anchor(marks, texts):
    """mark_targets: for every text fragment the mark's words fall in, offsets of those words."""
    by_page = {}
    for ti, t in enumerate(texts):
        by_page.setdefault(t["page"], []).append(ti)
    for m in marks:
        targets = []
        words = m.get("_words") or []
        for ti in by_page.get(m["page"], []):
            t = texts[ti]
            mine = [w for w in words if _center_in(w, t["bbox"], pad=1)]
            if not mine and not words and m["kind"] == "comment" and m.get("bbox") \
                    and _overlaps(m["bbox"], t["bbox"]):
                targets.append((ti, 0, 0))  # sticky note placed on this paragraph
                continue
            if not mine:
                continue
            span = locate(t["text"], " ".join(w["text"] for w in mine))
            if span:
                targets.append((ti, *span))
        m["targets"] = targets
    return marks


# ---------- entry ----------
def extract(path, *, vlm=None, text_engine="auto") -> dict:
    """Returns {"fragments": [...], "report": {...}}. Marks carry "targets" [(text_idx, inicio, fin)]."""
    report = {"native_annots": {}, "pages": [], "branch": None, "text_engine": None, "vlm": "off"}
    texts, marks = [], []
    reader = pypdf.PdfReader(str(path))
    pdoc = pdfium.PdfDocument(str(path))
    try:
        with pdfplumber.open(str(path)) as pl:
            docl = _docling_items(path) if text_engine in ("auto", "docling") else None
            report["text_engine"] = "docling" if docl is not None else "pdfplumber"
            if docl is not None:
                texts += docl
            for i, (pp, rp) in enumerate(zip(pl.pages, reader.pages)):
                pno = i + 1
                page = Page(pp, rp)
                report["pages"].append({"page": pno, "chars": page.chars, "rotate": page.rotate,
                                        "vector_colored_over_words": _vector_marks(pp)})
                if docl is None:
                    texts += _plumber_lines(pp, page, pno)
                if page.chars < 10:
                    report["pages"][-1]["scan"] = True
                    if vlm:
                        img = render(pdoc, i, annots=True)
                        r = vlm(img, "page")
                        if r and r["text"].strip():  # blank page: no fragment, not a "page is blank" sentence
                            texts.append({"kind": "text", "page": pno, "bbox": [0, 0, page.width, page.height],
                                          "text": r["text"], "origin": "vlm", "confidence": r["confidence"],
                                          "locator": {"disagreements": r["diffs"]},
                                          "extractor_version": f"{EXTRACTOR}+vlm"})
                    continue
                native = _native(page, pno, rp, report)
                flat = _flattened(page, pno, render(pdoc, i, annots=False), report)
                # A flattened detection under a native mark is the same mark rendered twice.
                flat = [f for f in flat if not any(n["kind"] == f["kind"] and n.get("bbox")
                                                   and _overlaps(n["bbox"], f["bbox"]) for n in native)]
                if vlm:
                    for m in native:
                        if m["kind"] == "handwriting":
                            b = m["bbox"]
                            crop = render(pdoc, i, annots=True).crop(
                                tuple(int(v * RENDER_SCALE) for v in [b[0] - 5, b[1] - 5, b[2] + 5, b[3] + 5]))
                            r = vlm(crop, "note")
                            if r:
                                m.update(text=r["text"], origin="vlm", confidence=r["confidence"])
                                m["locator"] = {**m.get("locator", {}), "disagreements": r["diffs"]}
                    if report["pages"][-1].get("ink_outside_text", 0) > 0.002 and not native                             and not report["pages"][-1].get("colored_background"):
                        r = vlm(render(pdoc, i, annots=True), "margin")
                        if r and r["text"].strip():
                            flat.append({"kind": "handwriting", "page": pno, "bbox": None, "text": r["text"],
                                         "origin": "vlm", "confidence": r["confidence"],
                                         "locator": {"disagreements": r["diffs"]},
                                         "extractor_version": f"{EXTRACTOR}+vlm"})
                marks += native + flat
        n_native = sum(1 for m in marks if m["origin"] == "annotation")
        n_flat = sum(1 for m in marks if m["origin"] == "color_mask")
        report["branch"] = ("native+flattened" if n_native and n_flat else "native" if n_native
                            else "flattened" if n_flat else "none")
        report["marks_native"], report["marks_flattened"] = n_native, n_flat
        report["vlm"] = "on" if vlm else "off"
        anchor(marks, texts)
    finally:
        pdoc.close()
    for m in marks:
        m.pop("_words", None)
        m.pop("_lines", None)
        m.pop("_anchor_text", None)
    return {"fragments": texts + marks, "report": report}
