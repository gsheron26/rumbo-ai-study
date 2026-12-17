"""API on 127.0.0.1:8000 (or ESTUDIO_PORT) plus the worker as a child process.

    backend/.venv/Scripts/python -I backend/serve.py
"""
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import uvicorn  # noqa: E402

from estudio.api import app  # noqa: E402

if __name__ == "__main__":
    worker = subprocess.Popen([sys.executable, "-I", str(HERE / "worker.py")])
    try:
        uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("ESTUDIO_PORT", 8000)))  # never 0.0.0.0
    finally:
        worker.terminate()
