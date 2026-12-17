"""Images and handwriting via VLM: DeepSeek transcribes, Haiku transcribes independently, we diff.

confidence = word agreement ratio (heuristic, not calibrated). Disagreements go to the UI.
"""
import io

from . import llm
from .textutil import word_agreement

PROMPTS = {
    "page": "Transcribe literalmente todo el texto de esta página (impreso y manuscrito), en orden de lectura. "
            "Si una palabra es ilegible escribe [ilegible]. No inventes ni completes. Solo el texto. "
            "Si la página no tiene texto responde exactamente: (ninguna)",
    "note": "Transcribe literalmente esta nota manuscrita. Si una palabra es ilegible escribe [ilegible]. "
            "Solo el texto, sin comentarios.",
    "margin": "Transcribe SOLO las notas escritas a mano (márgenes, entre líneas). Ignora el texto impreso. "
              "Si no hay notas a mano responde exactamente: (ninguna)",
    "image": "Transcribe literalmente todo el texto de esta imagen (apuntes, pizarra o libro), en orden de "
             "lectura. Si una palabra es ilegible escribe [ilegible]. No inventes. Solo el texto.",
}


def transcriber(con):
    """Callable(img, mode) -> {"text", "confidence", "diffs"}; raises llm.LLMUnavailable without a key."""
    def run(img, mode):
        buf = io.BytesIO()
        img.save(buf, "PNG")
        msg = [{"role": "user", "content": [{"type": "text", "text": PROMPTS[mode]},
                                            llm.image_part(buf.getvalue())]}]
        a = llm.chat(con, "ocr", msg)["text"].strip()
        b = llm.chat(con, "ocr_check", msg)["text"].strip()
        if mode in ("margin", "page") and a.strip(" .") == "(ninguna)":
            a = ""
        conf, diffs = word_agreement(a, b)
        return {"text": a, "confidence": round(conf, 3), "diffs": diffs[:50]}
    return run
