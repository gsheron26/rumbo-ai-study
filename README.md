<img src="assets/icon.svg" width="64" height="64" alt="">

# Rumbo: from your notes to your real exam

**Rumbo** turns a course's material into a study course split into modules. The material can be annotated PDFs, Word files, whiteboard photos, lecture recordings and personal notes. Rumbo then trains you in **the same exam format your professor uses**: oral exam, multiple choice or reasoning case. Every claim the AI generates cites the exact page or minute of your material.

> A personal AI product project, from discovery to a working MVP. I researched, designed and built it with coding agents.
> Stack: Python, FastAPI, React and TypeScript, with models via OpenRouter, ElevenLabs and local Whisper.
> The app UI and the research docs are in Spanish: the first target market is Spanish-speaking university students (Argentina and Uruguay).

![Today's session](docs/img/home.png)

---

## Contents

- [The problem](#the-problem)
- [What it offers](#what-it-offers)
- [Screenshots](#screenshots)
- [How the AI is implemented](#how-the-ai-is-implemented)
- [Architecture](#architecture)
- [Stack](#stack)
- [Installation](#installation)
- [Security and privacy](#security-and-privacy)
- [Product process](#product-process)

---

## The problem

- **Not everyone studies the same way.** Many students lack structure: they skip classes and don't follow the syllabus closely. Material arrives scattered (the virtual classroom, photos, recordings), and the professor decides what will be on the exam.
- **The exam format depends on the professor:** randomly drawn topics, written exams, oral exams with follow-up questions, multiple choice or applied cases. Studying the theory doesn't prepare you to *reason* through a case or to *explain* it out loud.
- **Today's AI erodes critical thinking.** Students use it to summarize and to answer, not to practice. Generic summaries also don't say where each fact came from, so there is no way to check whether the model made something up.

**Product hypothesis:** the gap is not "yet another summarizer". NotebookLM, Studocu, Knowt and Astra AI already do that. The gap is to **simulate the specific exam format of that professor's course**, to ask for an attempt before helping, and to always cite the source. The full competitive analysis is in [`docs/2026-12-06-hipotesis-producto.md`](docs/2026-12-06-hipotesis-producto.md) (Spanish).

## What it offers

| Step | What the student does | What Rumbo does |
|---|---|---|
| **1. Material** | Uploads annotated PDFs, Word files, photos, audio and notes | Extracts the text and **the student's own highlights, underlines and handwritten notes**, and transcribes audio locally |
| **2. How to study** | Picks formats: summary, narration, mind map, diagram, examples | Sets up the course per subject and exam date |
| **3. Proposal** | Reviews and edits the modules the AI proposes | Splits the material into coherent modules |
| **4. Course** | Studies module by module | Summary with **verified citations** (click → exact page and region of the PDF, or minute of the audio), "what you marked", voice narration and a mind map |
| **5. Today** | Opens the app and knows what to do | Daily plan based on the exam date: study, review what is due, or take a mock exam |
| **6. Exam** | Chooses what their real exam looks like | Generates multiple-choice, oral and reasoning questions from **their own** material |
| **7. Oral** | Answers by speaking (or typing) | Transcribes, lets the student correct the transcript, and gives feedback **per criterion**, with the citation to review |
| **8. Reasoning** | Solves a new case | 3-level rubric (needs work, getting there, solid) with evidence |
| **9. Result** | Sees what to reinforce | Schedules reviews with spaced repetition (FSRS) based on what is hard to remember |

## Screenshots

All of them come from **demo mode**, with sample Microeconomics data.

| Course with verifiable citations | Choosing the real exam format |
|---|---|
| ![Course](docs/img/curso.png) | ![Exam](docs/img/examen.png) |
| **Multiple choice: a wrong answer cites the source** | **Oral: feedback per criterion** |
| ![Quiz](docs/img/reto.png) | ![Oral](docs/img/oral.png) |
| **Reasoning case with a rubric** | **Result and scheduled reviews** |
| ![Reasoning](docs/img/razonamiento.png) | ![Result](docs/img/resultado.png) |

In the course view, a sentence with a wavy orange underline is one whose citation failed verification (see below). The `<script>…` line in the sample is there on purpose: it shows that HTML returned by a model is displayed as text and never executed.

## How the AI is implemented

### 1. One model per task, chosen with data

Routing lives in [`backend/config/models.toml`](backend/config/models.toml). Every call goes through OpenRouter (an OpenAI-compatible API), so switching models is a one-line change.

| Task | Model | Why |
|---|---|---|
| OCR of photos, scans and handwriting | `deepseek/deepseek-v4.1-flash` (reasoning off) | 248 of 264 key values correct in OpenRouter's OCR benchmark, at USD 0.16 per 1,000 pages |
| OCR cross-check | `anthropic/claude-haiku-5.5` | A **second lab** transcribes independently and the two are compared word by word. In the benchmark, the pair caught 34 of 35 misread words (USD 0.62 per 1,000 pages) |
| Modules, summary and questions | `anthropic/claude-haiku-5.5` | JSON output with a schema and verbatim citations |
| Citation judge | `deepseek/deepseek-v4.1-flash` | A **different** lab from the one that wrote the summary, so no model grades itself |
| Grading oral and reasoning answers | `anthropic/claude-haiku-5.5` | Rubric per criterion |
| Narration | ElevenLabs Multilingual v2 | Natural Spanish voice; the browser's local voice is a free fallback |
| Audio transcription | faster-whisper, **local** | No cost, and lecture audio is never sent to third parties |

### 2. Citations are verified, not trusted

Hallucination is the main risk of an education product. Each summary sentence carries citations `{fragment, start, end}` and goes through two checks ([`gen.py`](backend/estudio/gen.py), `verify_citations`):

1. **Deterministic, no LLM:** the cited text must exist *verbatim* in the original fragment.
2. **Independent judge:** another model decides whether that text *supports* the sentence, answering yes, no or partial.

If either check fails, the UI flags the sentence. The student can see what to trust and, with one click, open the exact page and region of the PDF (or the minute of the audio).

### 3. The student's own marks as a signal

What a student highlighted or annotated shows what they consider important. Rumbo captures it in two ways:

- **Native PDF annotations** are read without AI (QuadPoints, ink, comments).
- **"Flattened" marks drawn into the page** are detected with a color mask intersected with the words, and with a vision model only when there is handwriting.

Anything the AI read carries a `confidence` score, and the UI asks the student to confirm it ("The AI read this from an image (62 % confidence). Is it right?").

### 4. Measured evaluation, not eyeballing

The plan was ordered by risk. Milestone **M0** was a command-line ingestion test, with no UI, on real material annotated on a tablet. It produced a page-by-page report with the detected marks overlaid, to answer the biggest unknown first: can the student's marks be captured at all?

To measure it against a hand-made reference list, [`backend/metrics.py`](backend/metrics.py) computes:

- **recall and precision** of the detected marks;
- **CER** for OCR;
- **WER** for transcription.

The plan sets exit thresholds in advance. The formal measurement against a reference list is still pending.

Every model call is logged with tokens, cost, latency and `finish_reason` (`GET /api/usage`). That is how responses truncated by `max_tokens` were detected and fixed, for example.

### 5. Guardrails

| Risk | Mitigation | Where |
|---|---|---|
| Prompt injection from documents | Material is wrapped in `<documento>…</documento>` as **data**, with no tools and no URL access; the text cannot close the delimiter | `backend/estudio/llm.py` |
| Data retention by the provider | **Zero Data Retention** on every request (`provider.zdr = true`) | `models.toml` |
| Runaway spend | A USD cap for the LLM and a character cap for TTS; once reached, calls fail closed | `llm.py`, `tts.py` |
| Sending material without permission | `consent_external` per source: without consent nothing leaves the machine (narration included) | `gen.py`, `api.py` |
| Model-generated code (maps, diagrams) | Rendered in a `sandbox` iframe without `allow-same-origin`, with a no-network CSP | `frontend/src/components/Sandbox.tsx` |
| Malicious HTML in the summary | Escaped Markdown, no raw HTML | `frontend/src/lib/markdown.ts` |

## Architecture

```mermaid
flowchart LR
  subgraph FE["Frontend · React + Vite + TS"]
    UI["Screens: Today · Material · Course · Exam · Oral · Reasoning · Result"]
    PDF["react-pdf: jump to the cited page and region"]
    SB["markmap / mermaid in a sandboxed iframe"]
    FSRS["ts-fsrs: spaced repetition"]
  end

  subgraph BE["Backend · FastAPI (monolith)"]
    API["REST API + SSE status events"]
    DB[("SQLite WAL + FTS5<br/>blobs by sha256")]
    W["Worker in a separate process<br/>job queue with leases"]
  end

  subgraph ING["Ingestion"]
    D["Docling · pypdf · pdfplumber · pypdfium2<br/>python-docx"]
    WH["faster-whisper (local)"]
  end

  subgraph EXT["External services (with consent)"]
    OR["OpenRouter<br/>DeepSeek · Claude Haiku"]
    EL["ElevenLabs TTS"]
  end

  UI -- "HTTP /api" --> API
  API -- "SSE events" --> UI
  API <--> DB
  W <--> DB
  W --> D
  W --> WH
  W -- "ZDR · spend cap" --> OR
  W --> EL
```

**Decisions and why:**

- **Everything is a "fragment".** PDFs, Word files, images, audio and notes all end up in the same table, with their provenance (page, region, minute, origin, confidence). That is why citations, marks and search work the same for every source type.
- **Monolith + SQLite + one worker** instead of Postgres, Redis or microservices. It is enough to validate with users, installs in minutes and has no fixed cost. The worker does the heavy work (Docling, Whisper, LLM calls) **outside transactions** and saves in one short commit, so SQLite never has two writers.
- **Lazy, cached generation.** A format (narration, map, exam) is generated only when the student opens it, and it is stored by a hash of input + model + prompt. The same thing is never paid for twice.
- **Explicit API contract** ([`docs/contrato-api.md`](docs/contrato-api.md)). Frontend and backend were built in parallel, with a **demo mode** that mimics the backend.
- **No embeddings in the MVP:** for one course's material, FTS5 and per-module context are enough. They get added only if cross-course search becomes necessary.

## Stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite, TanStack Query, react-pdf, markmap, Mermaid, ts-fsrs, MediaRecorder |
| Backend | Python 3.12, FastAPI, Uvicorn, httpx, Pydantic, SQLite (WAL + FTS5), no ORM |
| Documents | Docling, pypdf, pdfplumber, pypdfium2, python-docx, NumPy, Pillow |
| AI | OpenRouter (DeepSeek V4.1 Flash, Claude Haiku 5.5), ElevenLabs, faster-whisper |
| Tests | pytest (backend), `node --test` (frontend) |

## Installation

### Option A: a 2-minute demo, no keys and no backend

Requires Node.js 22.18 or later (tested with 24.7).

```sh
git clone https://github.com/gsheron26/rumbo-ai-study.git
cd rumbo-ai-study/frontend
npm install
npm run mock        # opens http://127.0.0.1:5173
```

To see a ready-made course, open `http://127.0.0.1:5173/curso/1`. Data lives in memory and resets on reload.

### Option B: the full app

Requires Python 3.12 and Node.js 22.18 or later (tested with 24.7). An NVIDIA GPU is optional and speeds up transcription.

**1. Keys** (optional: without them local reading still works, but AI generation doesn't):

```sh
cp .env.example .env
# fill in OPENROUTER_API_KEY and ELEVENLABS_API_KEY
```

**2. Backend**

```sh
# macOS / Linux
python3.12 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
backend/.venv/bin/python -I backend/serve.py        # API on 127.0.0.1:8000 + worker
```

```powershell
# Windows
py -3.12 -m venv backend/.venv
backend/.venv/Scripts/python -m pip install -r backend/requirements.txt
backend/.venv/Scripts/python -I backend/serve.py
```

**3. Frontend** (in another terminal)

```sh
cd frontend
npm install
npm run dev         # http://127.0.0.1:5173, proxies /api to the backend
```

**Tests**

```sh
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
backend/.venv/bin/python -m pytest backend/tests     # on Windows: backend/.venv/Scripts/python
cd frontend && npm test
```

Models, spend caps, the voice and the Whisper model are configured in `backend/config/models.toml`. Data is stored in `data/` (or in the path set by `ESTUDIO_DATA`). More detail in [`backend/README.md`](backend/README.md) and [`frontend/README.md`](frontend/README.md) (Spanish).

## Security and privacy

- Keys are read only from `.env`, which is in `.gitignore`. The repo ships an empty `.env.example`.
- The API and the frontend listen only on `127.0.0.1` (never `0.0.0.0`), and CORS is limited to the frontend's origin.
- To share the demo through a tunnel there is an optional basic login (`BASIC_AUTH`) and an allowed-hosts list (`ALLOWED_HOSTS`), both set through environment variables.
- Deleting a source removes everything: the file, its fragments, the generated artifacts and the cache.

## Product process

The [`docs/`](docs/) folder (in Spanish) shows how decisions were made:

| Document | Contents |
|---|---|
| [`2026-12-05-app-estudio-personalizado.md`](docs/2026-12-05-app-estudio-personalizado.md) | Discovery: existing tools, what the community says (Reddit, HN), risks |
| [`2026-12-05-modelos-resumen-tts-video-mvp.md`](docs/2026-12-05-modelos-resumen-tts-video-mvp.md) | Model selection with benchmarks and costs; why video was left out of the MVP |
| [`2026-12-05-arquitectura-mvp-backend-frontend.md`](docs/2026-12-05-arquitectura-mvp-backend-frontend.md) | Architecture, milestones ordered by risk, and a user test plan with success criteria set in advance |
| [`2026-12-06-hipotesis-producto.md`](docs/2026-12-06-hipotesis-producto.md) | Competitive analysis, the product's wedge, and the cheapest test to validate who pays |
| [`decisiones.md`](docs/decisiones.md) | Log of validated decisions |
| [`contrato-api.md`](docs/contrato-api.md) | Frontend ↔ backend contract |
| [`canvas/`](docs/canvas/) | Screen designs |

**Next steps:** an exam-format profile per course (random topics, follow-up questions, grading criteria), a bank of past exams, and validating willingness to pay with a refundable deposit in one gatekeeper course.

## License

[MIT](LICENSE)
