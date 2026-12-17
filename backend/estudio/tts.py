"""ElevenLabs TTS adapter (Multilingual v2), direct, with a character cap."""
import re
import time

import httpx

from . import config, db

TRANSPORT: httpx.BaseTransport | None = None  # tests inject a MockTransport
CHUNK = 4500  # under the per-request text limit


class TTSUnavailable(RuntimeError):
    pass


def chunks(text: str, size: int = CHUNK) -> list[str]:
    out, cur = [], ""
    for s in re.split(r"(?<=[.!?…])\s+", text.strip()):
        if cur and len(cur) + len(s) + 1 > size:
            out.append(cur)
            cur = ""
        while len(s) > size:  # a single monster sentence
            out.append(s[:size])
            s = s[size:]
        cur = f"{cur} {s}".strip()
    return out + ([cur] if cur else [])


def synth(con, text: str) -> bytes:
    """MP3 bytes. Network outside transactions; usage logged in tts_calls."""
    key = config.secret("ELEVENLABS_API_KEY")
    if not key:
        raise TTSUnavailable("ELEVENLABS_API_KEY no está en .env")
    c = config.models()["tts"]
    used = con.execute("SELECT COALESCE(SUM(chars),0) FROM tts_calls").fetchone()[0]
    if used + len(text) > c["char_cap"]:
        raise TTSUnavailable(f"tope de caracteres TTS ({c['char_cap']}) alcanzado")
    audio = b""
    with httpx.Client(base_url=c["base_url"], timeout=180, transport=TRANSPORT) as h:
        for part in chunks(text):
            t0 = time.monotonic()
            r = h.post(f"/text-to-speech/{c['voice_id']}", params={"output_format": "mp3_44100_128"},
                       headers={"xi-api-key": key}, json={"text": part, "model_id": c["model_id"]})
            if r.status_code != 200:
                raise TTSUnavailable(f"ElevenLabs {r.status_code}: {r.text[:200]}")
            audio += r.content  # MP3 frames concatenate cleanly
            with db.tx(con):
                con.execute("INSERT INTO tts_calls(chars, voice_id, ms) VALUES (?,?,?)",
                            (len(part), c["voice_id"], int((time.monotonic() - t0) * 1000)))
    return audio
