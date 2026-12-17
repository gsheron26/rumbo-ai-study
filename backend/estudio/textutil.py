"""Small text helpers shared by anchoring and metrics."""
import re
from difflib import SequenceMatcher


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def locate(hay: str, needle: str) -> tuple[int, int] | None:
    """Offsets of needle inside hay (whitespace-tolerant), else best fuzzy block span."""
    needle = norm(needle)
    if not needle:
        return None
    # Map normalized positions back to raw positions.
    idx, raw = [], []
    prev_space = True
    for i, ch in enumerate(hay):
        if ch.isspace():
            if prev_space:
                continue
            ch, prev_space = " ", True
        else:
            prev_space = False
        idx.append(i)
        raw.append(ch)
    flat = "".join(raw)
    k = flat.find(needle)
    if k < 0:
        m = SequenceMatcher(None, flat, needle, autojunk=False)
        blocks = [b for b in m.get_matching_blocks() if b.size]
        if not blocks or sum(b.size for b in blocks) < 0.5 * len(needle):
            return None
        k, end = blocks[0].a, blocks[-1].a + blocks[-1].size
    else:
        end = k + len(needle)
    return idx[k], idx[end - 1] + 1


def levenshtein(a, b) -> int:
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]


def overlap(detected: str, reference: str) -> float:
    """Fraction of reference characters matched by detected (§9 criterion)."""
    d, r = norm(detected).lower(), norm(reference).lower()
    if not r:
        return 0.0
    m = SequenceMatcher(None, d, r, autojunk=False)
    return sum(b.size for b in m.get_matching_blocks()) / len(r)


def word_agreement(a: str, b: str) -> tuple[float, list[str]]:
    """Agreement ratio between two transcriptions + the words that differ."""
    wa, wb = norm(a).split(), norm(b).split()
    if not wa and not wb:
        return 1.0, []
    m = SequenceMatcher(None, wa, wb, autojunk=False)
    same = sum(bl.size for bl in m.get_matching_blocks())
    diffs = [f"{' '.join(wa[i1:i2])} ≠ {' '.join(wb[j1:j2])}"
             for op, i1, i2, j1, j2 in m.get_opcodes() if op != "equal"]
    return same / max(len(wa), len(wb)), diffs
