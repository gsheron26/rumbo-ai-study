# Backend de EstudioApp

Python 3.12, FastAPI, SQLite en modo WAL y un worker en un proceso aparte. El contrato con el frontend está en [`docs/contrato-api.md`](../docs/contrato-api.md).

## Instalación

```sh
py -3.12 -m venv backend/.venv
backend/.venv/Scripts/python -m pip install -r backend/requirements-dev.txt
```

Las claves van en `.env`, en la raíz del repo o en `backend/`, y nunca se versionan:

```
OPENROUTER_API_KEY=...
ELEVENLABS_API_KEY=...
```

## M0: prueba de ingesta

```sh
backend/.venv/Scripts/python -I backend/ingest.py <carpeta> [--allow-external] [--text-engine auto|docling|plumber]
backend/.venv/Scripts/python -I backend/metrics.py referencia.json
```

**`ingest.py`** escribe `data/m0.sqlite` y `data/reporte.html`.
- El reporte muestra cada página con las marcas superpuestas.
- Por cada PDF informa si encontró **anotaciones nativas** o si usó la **rama aplanada**.
- `--allow-external` da el consentimiento para mandar imágenes, escaneos y notas manuscritas al VLM. Sin esa opción, esas ramas se marcan como `skipped`.

**`metrics.py`** compara contra una lista de referencia de la forma `[{source, page, type, text}]`:
- Para las marcas calcula recall y precisión. Una detección acierta si el tipo coincide y se superpone en al menos 70 % de los caracteres.
- Las entradas `type: "ocr"` dan el CER y las `type: "asr"` dan el WER.

Para generar fixtures de prueba: `backend/.venv/Scripts/python backend/tests/fixtures.py <carpeta>`.

## M1: API y worker

```sh
backend/.venv/Scripts/python -I backend/serve.py      # API en 127.0.0.1:8000 y worker como proceso hijo
backend/.venv/Scripts/python -m pytest backend/tests  # RUN_DOCLING=1 agrega el test de Docling
```

- **Modelos por tarea:** se configuran en `config/models.toml`, junto con ZDR, el tope de gasto, la voz de ElevenLabs, el modelo de Whisper y los límites de subida.
- **Datos:** viven en `data/` (o en `ESTUDIO_DATA`): `estudio.sqlite`, `blobs/<sha256>` y `audio/`.
