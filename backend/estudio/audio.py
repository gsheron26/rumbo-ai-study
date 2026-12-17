"""Audio branch: local faster-whisper (no audio leaves the machine)."""
from . import config

EXTRACTOR = "asr-0.1"
_model = None


def _load():
    global _model
    if _model is None:
        from faster_whisper import WhisperModel
        c = config.models()["asr"]
        try:
            _model = WhisperModel(c["model"], device=c["device"], compute_type=c["compute_type"])
        except Exception:  # missing cuBLAS/cuDNN DLLs on Windows -> CPU
            _model = WhisperModel(c["model"], device="cpu", compute_type="int8")
    return _model


def segments_to_fragments(segments) -> list:
    return [{"kind": "transcript", "t_start": round(s.start, 2), "t_end": round(s.end, 2),
             "text": s.text.strip(), "origin": "asr", "locator": {"segment": i},
             "confidence": round(min(1.0, max(0.0, 1 + s.avg_logprob)), 3), "extractor_version": EXTRACTOR}
            for i, s in enumerate(segments) if s.text.strip()]


def extract(path, model=None) -> dict:
    global _model
    model = model or _load()
    lang = config.models()["asr"]["language"]
    try:
        segs, info = model.transcribe(str(path), language=lang, vad_filter=True)
        segs = list(segs)  # CUDA DLL errors surface here, at the first decode
    except RuntimeError:
        from faster_whisper import WhisperModel
        model = _model = WhisperModel(config.models()["asr"]["model"], device="cpu", compute_type="int8")
        segs, info = model.transcribe(str(path), language=lang, vad_filter=True)
        segs = list(segs)
    frags = segments_to_fragments(segs)
    return {"fragments": frags, "report": {"segments": len(frags), "duration_s": getattr(info, "duration", None)}}
