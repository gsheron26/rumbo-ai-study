"""Config: models.toml + secrets from .env (parsed by hand: `python -I` ignores the environment)."""
import os
import tomllib
from functools import cache
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
ROOT = BACKEND.parent
DATA = Path(os.environ.get("ESTUDIO_DATA", ROOT / "data"))


@cache
def models() -> dict:
    return tomllib.loads((BACKEND / "config" / "models.toml").read_text(encoding="utf-8"))


def _dotenv() -> dict:
    out = {}
    for p in (BACKEND / ".env", ROOT / ".env"):
        if p.is_file():
            for line in p.read_text(encoding="utf-8").splitlines():
                k, sep, v = line.strip().partition("=")
                if sep and not k.startswith("#"):
                    out.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    return out


def secret(name: str) -> str | None:
    """Only .env (or the real environment when not isolated). Never logged."""
    return _dotenv().get(name) or os.environ.get(name) or None


def db_path() -> Path:
    return DATA / "estudio.sqlite"
