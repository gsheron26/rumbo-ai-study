import json
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from estudio import config, db, ingest, llm, tts  # noqa: E402
import fixtures  # noqa: E402


def _no_network(request):
    raise AssertionError(f"un test intentó salir a la red: {request.url}")


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    """Even with real keys in .env, tests never reach OpenRouter or ElevenLabs."""
    monkeypatch.setattr(config, "secret", lambda name: None)
    monkeypatch.setattr(llm, "TRANSPORT", httpx.MockTransport(_no_network))
    monkeypatch.setattr(tts, "TRANSPORT", httpx.MockTransport(_no_network))


@pytest.fixture(scope="session")
def fx(tmp_path_factory):
    d = tmp_path_factory.mktemp("fx")
    truth = fixtures.make_all(d)
    return d, truth


@pytest.fixture
def data(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA", tmp_path / "data")
    monkeypatch.setattr(ingest, "PDF_TEXT_ENGINE", "plumber")  # Docling is tested separately
    return tmp_path / "data"


@pytest.fixture
def con(data):
    c = db.connect(data / "t.sqlite")
    yield c
    c.close()


class FakeOpenRouter:
    """httpx.MockTransport for OpenRouter: answers per model, records requests."""

    def __init__(self, answers=None, finish="stop", cost=0.001):
        self.answers, self.finish, self.cost, self.requests = answers or {}, finish, cost, []

    def __call__(self, request: httpx.Request):
        body = json.loads(request.content)
        self.requests.append(body)
        a = self.answers.get(body["model"], "ok")
        text = a(body) if callable(a) else a
        return httpx.Response(200, json={
            "model": body["model"],
            "choices": [{"finish_reason": self.finish, "message": {"content": text}}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5, "cost": self.cost}})


@pytest.fixture
def openrouter(monkeypatch):
    fake = FakeOpenRouter()
    monkeypatch.setattr(llm, "TRANSPORT", httpx.MockTransport(fake))
    monkeypatch.setattr(config, "secret", lambda name: "test-key")
    return fake
