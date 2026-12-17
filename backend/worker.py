"""Single worker, separate process: leases jobs and does the heavy work (parsing, ASR, LLM, TTS).

    backend/.venv/Scripts/python -I backend/worker.py
"""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from estudio import config, db, gen, ingest, jobs  # noqa: E402

jobs.HANDLERS.update(ingest=ingest.run, artifact=gen.run_artifact)


def main():
    con = db.connect(config.db_path())
    print("worker listo", flush=True)
    while True:
        if not jobs.run_one(con):
            time.sleep(0.5)


if __name__ == "__main__":
    main()
