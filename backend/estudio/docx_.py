"""Word branch: paragraph text + run highlights/shading + comments, one walk over the XML.

shortcut: python-docx only (no Docling) — paragraphs are enough to anchor marks; add Docling
for tables/headings structure if the real .docx files need it.
"""
import zipfile

import docx
from docx.oxml.ns import qn

EXTRACTOR = "docx-0.1"
W_T, W_TAB, W_BR, W_CR = qn("w:t"), qn("w:tab"), qn("w:br"), qn("w:cr")
NO_FILL = {None, "auto", "FFFFFF", "ffffff"}


def _run_mark(r):
    rpr = r.find(qn("w:rPr"))
    if rpr is None:
        return None
    hl = rpr.find(qn("w:highlight"))
    if hl is not None and hl.get(qn("w:val")) not in (None, "none"):
        return hl.get(qn("w:val"))
    shd = rpr.find(qn("w:shd"))
    if shd is not None and shd.get(qn("w:fill")) not in NO_FILL:
        return "#" + shd.get(qn("w:fill")).lower()
    return None


def _comments(path) -> dict:
    """{comment_id: text} read straight from word/comments.xml."""
    out = {}
    with zipfile.ZipFile(path) as z:
        if "word/comments.xml" not in z.namelist():
            return out
        from lxml import etree
        root = etree.fromstring(z.read("word/comments.xml"))
    for c in root.iter(qn("w:comment")):
        out[c.get(qn("w:id"))] = "".join(t.text or "" for t in c.iter(W_T))
    return out


def extract(path) -> dict:
    d = docx.Document(str(path))
    comments = _comments(path)
    texts, marks = [], []
    open_comments = {}  # id -> [(para_idx, start)]
    for pi, p in enumerate(d.paragraphs):
        buf, cur = [], None  # cur = (color, start) of an open highlight run
        pidx = len(texts)

        def close_hl(end):
            nonlocal cur
            if cur and end > cur[1]:
                marks.append({"kind": "highlight", "color": cur[0], "_p": pidx, "_s": cur[1], "_e": end})
            cur = None

        for el in p._p.iter():
            if el.tag == qn("w:commentRangeStart"):
                open_comments.setdefault(el.get(qn("w:id")), []).append((pidx, len("".join(buf))))
            elif el.tag == qn("w:commentRangeEnd"):
                cid = el.get(qn("w:id"))
                starts = open_comments.pop(cid, [(pidx, 0)])
                marks.append({"kind": "comment", "text": comments.get(cid, ""), "_cid": cid,
                              "_range": (starts[0], (pidx, len("".join(buf))))})
            elif el.tag == qn("w:r"):
                color = _run_mark(el)
                start = len("".join(buf))
                if color != (cur[0] if cur else None):
                    close_hl(start)
                    if color:
                        cur = (color, start)
                for c in el:
                    if c.tag == W_T:
                        buf.append(c.text or "")
                    elif c.tag == W_TAB:
                        buf.append("\t")
                    elif c.tag in (W_BR, W_CR):
                        buf.append("\n")
        close_hl(len("".join(buf)))
        texts.append({"kind": "text", "page": None, "text": "".join(buf), "origin": "text_layer",
                      "confidence": 1.0, "locator": {"paragraph": pi}, "extractor_version": EXTRACTOR})

    out = []
    for m in marks:
        if m["kind"] == "highlight":
            t = texts[m["_p"]]["text"]
            out.append({"kind": "highlight", "text": t[m["_s"]:m["_e"]], "color": m["color"],
                        "origin": "annotation", "confidence": 1.0, "extractor_version": EXTRACTOR,
                        "locator": {"paragraph": texts[m["_p"]]["locator"]["paragraph"]},
                        "targets": [(m["_p"], m["_s"], m["_e"])]})
        else:
            (p0, s0), (p1, s1) = m["_range"]
            targets = [(pi, s0 if pi == p0 else 0, s1 if pi == p1 else len(texts[pi]["text"]))
                       for pi in range(p0, p1 + 1)]
            out.append({"kind": "comment", "text": m["text"], "origin": "annotation", "confidence": 1.0,
                        "extractor_version": EXTRACTOR, "locator": {"comment_id": m["_cid"]},
                        "targets": targets})
    report = {"highlights": sum(m["kind"] == "highlight" for m in out),
              "comments": sum(m["kind"] == "comment" for m in out), "comments_in_file": len(comments),
              "branch": "native"}
    return {"fragments": texts + out, "report": report}
