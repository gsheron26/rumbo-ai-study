# Arquitectura del MVP (backend y frontend), plan de implementación y prueba con un usuario

*Investigación del 5 de diciembre de 2026. Se apoya en dos reportes anteriores: [la app de estudio personalizada](2026-12-05-app-estudio-personalizado.md) y [los modelos de resumen, TTS y video](2026-12-05-modelos-resumen-tts-video-mvp.md), cuyos "Requisitos del MVP" siguen valiendo. Las pantallas son las 9 del canvas aprobado.*

## 1. Resumen

1. **Arquitectura:** un monolito en Python con **FastAPI, SQLite en modo WAL, archivos en disco y un solo worker**. El frontend es **React, Vite y TypeScript**, y reproduce las 9 pantallas del canvas. Para una prueba local con un usuario no hacen falta Postgres ni Redis. En esto me aparto de lo que propusieron los 4 modelos, y lo justifico en §5.
2. **Material heterogéneo:**
   - Toda fuente (PDF, Word, imagen, audio, nota) se convierte en **fragmentos** con su procedencia: página, *bbox*, minuto, `origin` y `confidence`.
   - Las **marcas del alumno** (resaltados, subrayados, tinta, notas a mano) son fragmentos ligados al texto que marcan.
   - Si las marcas son anotaciones nativas del PDF se extraen sin IA. Si están "aplanadas" (dibujadas dentro de la página) se detectan con color, o con visión cuando hay letra a mano.
3. **Modelos vía OpenRouter, uno por tarea:**
   - **OCR y manuscritos:** DeepSeek V4.1 Flash con el razonamiento apagado, verificado con Claude Haiku 5.5 (~$0,62 por 1.000 páginas).
   - **Resumen y preguntas:** Haiku 5.5. GPT-6 Luna quedó descartada para OCR porque **inventó valores** en el benchmark de OpenRouter.
   - **Fuera de OpenRouter:** la narración va directo a ElevenLabs y la transcripción de audio es local con faster-whisper.
4. **Plan:** el **hito M0** es una prueba de ingesta por línea de comandos sobre *tus* archivos reales, sin interfaz. Responde la mayor incógnita, que es si se pueden capturar tus marcas. Después vienen el backend y la interfaz, y luego la sesión con un usuario, con criterios de éxito fijados de antemano (§9).
5. **Confianza:** alta en el diseño de almacenamiento y en el flujo. Media-baja en la captura de marcas aplanadas y en el OCR de letra cursiva en español, porque ningún benchmark lo mide: el M0 está para eso.

## 2. Arquitectura recomendada

```
┌──────────── Frontend: React + Vite + TS ─────────────┐
│ 01 Inicio (subida) · 02 Formato · 03 Propuesta        │
│ 04 Curso (fuentes ☑ · lección · pestañas) · 05 Examen │
│ 06 Reto · 07 Oral · 08 Razonamiento · 09 Resultado    │
│ react-pdf (pdf.js) para ir a la página/bbox citada    │
│ markmap · mermaid (en iframe sandbox) · ts-fsrs       │
└───────────────┬──────────── HTTP + SSE (estado) ──────┘
┌───────────────▼──── Backend: FastAPI (monolito) ──────┐
│ /sources  /courses  /modules/{id}/artifacts/{tipo}     │
│ Worker único (proceso aparte) ← tabla jobs (lease)     │
│   ├ Ingesta:                                           │
│   │  PDF texto+layout ........ Docling                 │
│   │  PDF anotaciones nativas . pypdf / pdfplumber      │
│   │  PDF render de página .... pypdfium2               │
│   │  Marcas aplanadas ........ máscara de color ∩ palabras; VLM si hay tinta/letra │
│   │  Word ..................... Docling + python-docx (resaltado de run, comentarios) │
│   │  Imágenes/fotos ........... VLM (OpenRouter)        │
│   │  Audio .................... faster-whisper (local) │
│   │  Notas P·C·F .............. directo                 │
│   ├ Generación: adaptador LLM → OpenRouter (tarea→modelo) │
│   └ TTS: adaptador → ElevenLabs (directo) · Gemini TTS │
│ SQLite (WAL, 1 escritor) + FTS5 · data/blobs/<sha256>  │
└────────────────────────────────────────────────────────┘
```

### Modelo de datos

Es eficiente porque cualquier fuente cae en la misma tabla.

```
users(id, nombre)
sources(id, user_id, kind[pdf|docx|image|audio|note], mime, sha256, path, filename,
        meta JSON, status, consent_external BOOL, created_at)      -- el archivo se guarda una sola vez
fragments(id, source_id, user_id, kind[text|highlight|underline|strike|ink|handwriting|comment|transcript|note],
          page, bbox JSON (pt PDF, origen arriba-izq), t_start, t_end,
          locator JSON (Word: párrafo/run; audio: segmento), text, color,
          origin[text_layer|annotation|color_mask|vlm|asr|user], confidence, -- confidence: heurística (acuerdo DeepSeek/Haiku, área de máscara), no calibrada
          confirmed_by_user BOOL, extractor_version)
mark_targets(mark_id, fragment_id, inicio, fin)                   -- N:M: un resaltado puede cruzar párrafos/páginas o cubrir media oración
fragments_fts (FTS5, tokenizer unicode61 remove_diacritics)       -- "Pregúntale a tu material"
courses(id, user_id, titulo, examen_fecha, formatos JSON)
modules(id, course_id, orden, titulo, fragment_ids JSON)
artifacts(id, module_id, tipo[resumen|narracion|mapa|diagrama|examen], estado, payload JSON,
          citas JSON[{fragment_id, inicio, fin}], hash(entrada+modelo+prompt+esquema), costo_usd)
jobs(id, tipo, ref_id, input_hash, version, estado, intentos, locked_until, error, UNIQUE(input_hash, tipo, version))
items(id, module_id, tipo[mc|oral|razonamiento], payload JSON, fragment_id)   -- el examen
reviews(item_id, fsrs_state JSON, due_at)                         -- ts-fsrs
llm_calls(id, tarea, modelo, tokens_in, tokens_out, costo_usd, ms, finish_reason)
```

- Las **marcas** son fragmentos más. `mark_targets` las une al texto que cubren, con offsets, así que "lo que el alumno marcó" es una consulta (`JOIN mark_targets`).
- **Escaneos sin capa de texto:** primero el OCR crea fragmentos de texto con bbox por línea y después se anclan las marcas a esos fragmentos.
- **Escrituras cortas y en serie:** la API escribe lo del usuario (subidas, edición de módulos, `confirmed_by_user`, `reviews`, grabaciones). El worker corre como **proceso separado** y hace Docling, Whisper y las llamadas a LLM **fuera de toda transacción**. Después guarda el resultado en un solo commit corto. En modo WAL, SQLite deja escribir a uno por vez y `busy_timeout=5000` absorbe las esperas. Así se cumple el requisito de "un solo escritor".
- `origin` y `confidence` permiten que la interfaz avise cuando algo lo **leyó la IA** (OCR o visión) y pedir que lo confirmes.
- No hay embeddings en el MVP: para el material de un curso alcanzan FTS5 y el contexto por módulo. Los agregaría solo si hiciera falta buscar entre cursos.

### Captura de marcas en PDF (dos ramas)

| Caso | Cómo | Herramienta | Riesgo |
|---|---|---|---|
| Resaltado, subrayado o tachado **nativo** | Leer `/QuadPoints` línea por línea y sacar el texto bajo cada cuadrilátero. No usar `/Rect`, que en un resaltado de varias líneas atrapa texto vecino | pypdf (anotaciones) + pdfplumber (palabras con coordenadas) | Bajo |
| Comentario o nota de texto nativa | `/Contents` de la anotación Text o FreeText | pypdf | Bajo |
| Tinta **nativa** (`/Ink`) | Cruzar los trazos con las cajas de palabras: si un trazo cruza o rodea palabras, cuenta como subrayado o círculo. Si el trazo cae en el margen, recortar esa zona con pypdfium2 y pasarla al VLM como nota manuscrita | pypdf + pypdfium2 + VLM | Medio |
| Marcas **aplanadas** (dibujadas dentro de la página) | La capa de texto ya da las palabras. Solo hay que encontrar las marcas: una máscara del color del resaltador cruzada con las cajas de palabras, y el VLM para tinta o letra a mano | pypdfium2 + numpy + VLM | **Alto**: hay que medirlo en M0 |
| Escaneo sin capa de texto | VLM de toda la página, con verificación cruzada | OpenRouter | Medio |

En Goodnotes, si al exportar están apagadas las opciones "Include Annotation" y "Include Page Background", las marcas no salen en el PDF ([soporte de Goodnotes](https://support.goodnotes.com/hc/en-us/articles/360000629576-Include-Annotations-and-Page-Backgrounds-in-PDF-Exports), no verificada). Hay que saber **qué app usaste** (§8).

### Enrutado de modelos

`config/models.toml`. El cliente HTTP llama a OpenRouter, que es compatible con OpenAI; litellm no hace falta.

| Tarea | Modelo | Ajustes | Por qué |
|---|---|---|---|
| OCR de imagen, manuscrito o página escaneada | `deepseek/deepseek-v4.1-flash` | `reasoning: none`, comprobar `finish_reason` | 248/264 valores clave en el benchmark de OpenRouter, a $0,16 por 1.000 páginas (Tesseract se midió aparte: 46/88) |
| Verificación cruzada del OCR | `anthropic/claude-haiku-5.5` | Comparar palabra por palabra con la de DeepSeek y marcar dónde no coinciden | Ese par detectó 34 de 35 palabras mal leídas, por $0,62 por 1.000 páginas |
| Resumen, módulos y preguntas | `anthropic/claude-haiku-5.5` (alternativa: `deepseek-v4.1-flash`) | JSON con esquema, citas `{fragment_id, inicio, fin}` | Lo eligió el reporte anterior, al mismo precio que Luna ($0,10/$0,50). Se confirma en M1 con tu material |
| Juez de citas (paso 2 del verificador) | `deepseek/deepseek-v4.1-flash` | `reasoning: none`. Responde sí, no o parcial | Lo hace un laboratorio distinto al que escribió el resumen, para que el modelo no se califique a sí mismo. En OCR, el cruce entre laboratorios detectó 34 de 35 errores |
| Contexto largo (un libro entero) | `google/gemini-3.5-flash-lite` | — | Un millón de tokens de contexto |
| Corrección del oral | `anthropic/claude-haiku-5.5` | Rúbrica y transcripción | — |
| Narración | **ElevenLabs** directo (Multilingual v2, voces argentinas) | Adaptador. Respaldo: Gemini TTS solo si no se exige ZDR estricto. En modo solo local, Chatterbox (calidad menor) | No pasa por OpenRouter |
| Transcripción de clases y del oral | faster-whisper local | — | Sin costo y sin enviar audio a terceros |

**Privacidad:** activar **ZDR** en OpenRouter (Zero Data Retention: el proveedor no guarda prompts ni respuestas), con `provider.zdr: true` en cada llamada o en la configuración de la cuenta. Aun con ZDR, desde octubre de 2026 Google exige *Safety Retention* en Vertex (puede guardar lo que sus filtros marquen, hasta 90 días) ([doc de OpenRouter](https://openrouter.ai/docs/guides/features/zdr)). Si queremos ZDR estricto, Gemini queda fuera.

### Requisitos del MVP

Se mantienen sin cambios los del reporte anterior: citas por fragmento y offset que además respalden la afirmación, renderers en sandbox con CSP, SQLite en WAL con un solo escritor, límites de subida, tope de gasto, consentimiento, borrado completo, modo solo local y corrección manual de transcripciones.

Se agregan cuatro, a partir de la auditoría:
- **Verificador de citas en dos pasos.** Primero, el texto citado tiene que existir literalmente en `fragments.text[inicio:fin]`, sin LLM. Después, DeepSeek V4.1 Flash (un laboratorio distinto al del resumen) juzga si ese texto respalda la frase y responde sí, no o parcial. Si cualquiera de los dos falla, la frase se marca en la interfaz.
- **Salida segura.** El resumen y el `reporte.html` se renderizan como texto escapado (Markdown sin HTML crudo). La API escucha solo en `127.0.0.1`, con CORS limitado al origen de Vite.
- **Consentimiento heredado.** El `consent_external` de una fuente se aplica también al texto que se envía a ElevenLabs.
- **Documentos como datos.** El texto del usuario va al LLM entre delimitadores, sin herramientas ni acceso a URLs.

## 3. Plan de implementación (hitos por riesgo)

| Hito | Qué | Resultado | Tamaño |
|---|---|---|---|
| **M0. Prueba de ingesta** (sin interfaz) | `ingest.py <carpeta>` lee tus archivos y escribe en SQLite. Cubre: PDF texto con Docling, anotaciones nativas con QuadPoints, tinta, marcas aplanadas (color y VLM), Word, imágenes, audio. PyMuPDF se usa como **oráculo local** para comparar (la AGPL no afecta una prueba local) y queda fuera del producto. Incluye 3 muestras de voz de ElevenLabs con un texto tuyo | Un `reporte.html` con cada página, las marcas detectadas superpuestas y el texto extraído. **Puerta de salida:** los umbrales de ingesta del §9. Si no se cumplen, se rediseña antes de construir la interfaz | 4–6 días |
| **M1. Backend base** | FastAPI con `/sources` y `/courses`. Tabla `jobs` con lease y worker en **proceso separado**, SSE de estado. Adaptador LLM con `llm_calls` (costo y latencia) y adaptador TTS. Además: límites de subida, tope de gasto, `consent_external` y borrado completo de una fuente (blob, fragmentos, artefactos y caché) | API que crea un curso con módulos y resumen con citas verificadas, más una medición real de latencia | 4–5 días |
| **M2. Frontend: material → curso** | Pantallas 01 Inicio (subida y estado), 02 Formato, 03 Propuesta y 04 Curso (fuentes ☑, lección, pestañas perezosas, chips de cita que abren el PDF en la página y bbox) | Recorrido de punta a punta hasta estudiar un módulo | 4–5 días |
| **M3. Formatos** | Narración con ElevenLabs, mapa con markmap y diagrama con Mermaid, ambos en iframe sandbox | Pestañas Narración y Mapa | 2 días |
| **M4. Examen y repaso** | Pantallas 05 Examen, 06 Reto (opción múltiple), 07 Oral (grabar → faster-whisper → rúbrica), 08 Razonamiento y 09 Resultado (ts-fsrs) | Ciclo completo | 4–5 días |
| **M5. Prueba con usuario** | Ver §9 | Informe de la sesión | 1 día |

**Stack:**
- **Backend:** Python 3.12, FastAPI, httpx, pydantic, docling, pypdf, pdfplumber, pypdfium2, python-docx, faster-whisper, numpy, sqlite3 de la biblioteca estándar. **Sin ORM, Redis ni Postgres** en el MVP.
- **Frontend:** React, Vite, TypeScript, TanStack Query, react-pdf, markmap-lib, mermaid, ts-fsrs. Grabación de audio con MediaRecorder.
- **Video:** queda fuera del MVP, como decidió el reporte anterior.

## 4. Herramientas existentes

Se consultaron con `gh api`, PyPI y OSV el 5 de diciembre de 2026. CVE se refiere a la última versión publicada. "s/d" significa que Scorecard no tiene datos. GitHub da las fechas de push en UTC, por eso algunas figuran como 2026-12-06.

| Herramienta | ⭐ | Licencia | Último push | CVE (última) | Veredicto |
|---|---|---|---|---|---|
| docling-project/docling | 71,5k | MIT | 2026-12-04 | 2.156.0: ninguno | **Usar** (PDF, DOCX, imágenes → estructura) |
| py-pdf/pypdf | 10,3k | BSD-3-Clause (PyPI) | 2026-12-05 | 7.2.0: ninguno | **Usar** para anotaciones |
| jsvine/pdfplumber | 11k | MIT | 2026-11-21 | 0.11.11: ninguno | **Usar** para palabras con coordenadas |
| pypdfium2-team/pypdfium2 | 876 | BSD-3-Clause / Apache-2.0 (PyPI) | 2026-12-01 | 5.15.2: ninguno | **Usar** para renderizar (binding comunitario de PDFium, 876⭐) |
| pymupdf/PyMuPDF | 11,3k | **AGPL-3.0** | 2026-12-04 | — | **Evitar.** Los 4 modelos lo propusieron, pero la AGPL obliga a publicar el código si se ofrece como servicio. Sirve para una prueba local, no para el producto |
| python-openxml/python-docx | 5,8k | MIT | 2026-08-01 | 1.2.0: ninguno | **Usar** para resaltados y comentarios de Word (el HISTORY dice "Add support for comments") |
| SYSTRAN/faster-whisper | 27,3k | MIT | 2026-11-25 | 1.2.1: ninguno | Usar |
| fastapi/fastapi | 105k | MIT | 2026-12-05 | 0.165.2: ninguno | Usar |
| open-spaced-repetition/ts-fsrs | 905 | MIT | 2026-12-05 | — | Usar (implementación de la organización open-spaced-repetition) |
| markmap/markmap · mermaid-js/mermaid | 13k · 91k | MIT | dic-2026 | ninguno | Usar, en sandbox |
| wojtekmaj/react-pdf (pdf.js) | 11k (pdf.js 54k) | MIT (Apache-2.0) | 2026-12-03 | — | Usar para ir a la cita |
| datalab-to/chandra | 12,8k | Código Apache-2.0, **pesos OpenRAIL-M modificada** | 2026-12-04 | — | No usar en el MVP: el mejor en letra cursiva, pero tarda **91 s/página** en una GPU L4 y su licencia restringe el uso comercial |
| datalab-to/marker · surya | 41k · 21,7k | Apache-2.0 (los pesos no se revisaron) | 2026-12-04 | — | Alternativa local para más adelante |
| opendatalab/MinerU | 84,8k | Apache-2.0 **con términos comerciales extra** | 2026-12-06 | — | No usar |
| allenai/olmocr | 19,9k | Apache-2.0 | 2026-03-25 | — | No cumple la regla de actividad (6 meses) |
| BerriAI/litellm | 64,6k | MIT (salvo `enterprise/`) | 2026-12-06 | 1.112.2: ninguno | Innecesario: OpenRouter ya es compatible con OpenAI |
| asg017/sqlite-vec | 8,3k | Apache-2.0 | 2026-05-18 | — | No cumple la regla de actividad; y sin embeddings no hace falta |
| python-arq/arq | 3k | MIT | 2026-04-16 | — | No cumple la regla de actividad; y Redis no hace falta |
| Unstructured-IO/unstructured | 15,8k | Apache-2.0 | 2026-12-05 | — | Duplicaría lo que hace Docling |
| HKUDS/RAG-Anything | 25,5k | MIT | 2026-12-03 | — | Un grafo multimodal es demasiado para el MVP |

## 5. Comparación con las propuestas de DeepSeek, GLM, Qwen y ChatGPT

| Decisión | DeepSeek | GLM | Qwen | ChatGPT | **Este plan** | Por qué |
|---|---|---|---|---|---|---|
| API | FastAPI | FastAPI | Node + Fastify | FastAPI | **FastAPI** | 3 de 4. Además, las librerías de PDF, OCR y Whisper son de Python |
| Base de datos | Postgres + pgvector | **SQLite** + sqlite-vec + FTS5 | Postgres + pgvector | Postgres + pgvector | **SQLite (WAL) + FTS5**, sin vectores | **Me aparto del consenso (3 de 4):** la prueba es local con 1 usuario y la crítica del reporte anterior pidió WAL con un escritor. La migración a Postgres queda prevista porque el modelo de datos ya trae `user_id` |
| Cola | Redis + rq/arq | Redis + arq | BullMQ + Redis | Redis + RQ | **Tabla `jobs` en SQLite + 1 worker** | **Me aparto del consenso (4 de 4):** Redis es un servicio más para operar en local, y arq está inactivo |
| Fragmento unificado con procedencia | Sí (`Fragment` único) | Sí | Sí (bbox) | Sí | **Sí, y las marcas también son fragmentos** | Consenso 4 de 4 |
| Anotaciones PDF | PyMuPDF `annots()` | PyMuPDF + recorte → visión | Unstructured/PyMuPDF + Vision API | PyMuPDF + Tesseract + VLM | **pypdf/pdfplumber + QuadPoints, pypdfium2 + VLM** | Consenso en "nativas + visión para lo aplanado". Cambio PyMuPDF por la AGPL |
| OCR de manuscritos | VLM vía OpenRouter | VLM (Gemini Flash) | Google Vision / Textract | Tesseract + VLM | **VLM DeepSeek V4.1 Flash, verificado con Haiku 5.5** | Tesseract leyó 46 de 88 valores en el benchmark: queda descartado |
| Enrutador de modelos | litellm | config por tarea | OpenRouter + fallback a Groq | adaptador por tarea | **Adaptador propio con httpx + `models.toml`** | Consenso en "un modelo por tarea" |
| Frontend | Next.js | **Vite** | Next.js | **Vite** | **Vite + React** | **Empate 2–2.** Para una SPA local con backend en Python, Vite es más simple: no hay SSR ni SEO que aprovechar |
| Repaso | FSRS | FSRS (ts-fsrs) | SM-2 | SM-2 | **ts-fsrs** | **Empate 2–2.** El reporte anterior ya eligió FSRS |
| Mapa mental | markmap | markmap | markmap | markmap | markmap (+ Mermaid para diagramas) | Consenso 4 de 4 |
| TTS | ElevenLabs/Gemini | ElevenLabs/Gemini | **Piper** local | ElevenLabs/Gemini | ElevenLabs + Gemini de respaldo | Piper sacó 5/10 en la comparación de Reddit del reporte anterior |
| Mayor riesgo | OCR manuscrito, bbox inventados | **Captura de marcas** ("validar con PDFs reales") | Anotaciones manuscritas | Manuscritos y marcas | **El M0 mide justo eso** | Consenso 4 de 4 |

**Confianza por modelo:**
- **Qwen: baja.** Volvió a inventar rutas de repos (`DaniDpl/docling`, cuando el repo real es docling-project/docling) y cifras de estrellas, y propuso SM-2, Piper y Elasticsearch sin justificarlo.
- **DeepSeek y GLM: las más concretas.** GLM es la única que propuso SQLite y la que pidió validar primero con tus PDFs.
- **ChatGPT: la más prudente,** aunque genérica.

## 6. Lo que dice la comunidad

- [Reddit] r/LocalLLaMA comparó 8 parsers con 14 capacidades (ago-2026). En **letra a mano**, "XBerg, LiteParse y PDLA devolvieron ruido o nada". LightOnOCR "escribió texto fluido, confiado y equivocado" sobre una mancha. Chandra fue el mejor, pero tardó 91 s/página en una L4. Un comentario: "devolver nada en cursiva es casi más seguro que el texto inventado". https://www.reddit.com/r/LocalLLaMA/comments/1vh7bxu/i_compared_even_more_parsers_on_14_pdfparsing/
- [GitHub, mantenedor de PyMuPDF] "El texto resaltado no es parte de la anotación, es parte del PDF: hay que extraer el texto dentro del rectángulo del resaltado". https://github.com/pymupdf/PyMuPDF/discussions/1573
- [OpenRouter, benchmark] 15 VLM y Tesseract sobre 8 páginas sintéticas en **inglés** (no prueba español ni PDF anotados):
  - GPT-6 Luna **inventó** dígitos de tarjeta y contraseñas en un recibo borroso.
  - Apagar el razonamiento abarató 4 de 5 modelos sin perder valores.
  - Comparar dos modelos de laboratorios distintos detectó 34 de 35 errores.
  - Todos los VLM transcribieron perfecto la letra prolija; en la letra desordenada las fallas fueron sobre todo nombres propios.
  - https://openrouter.ai/blog/insights/best-ocr-model/
- [OpenRouter, docs] ZDR por grupo de modelos y por petición. Google exige Safety Retention en Vertex desde el 18-oct-2026. https://openrouter.ai/docs/guides/features/zdr
- [X] @amohseni (5-dic): para expedientes con letra a mano usa Gemini Flash-Lite en cada página y escala a un modelo mayor solo si hay letra, casillas o tablas; 0,86 ¢/página. https://x.com/amohseni/status/2129204389575319645
- [X] @jerryjliu0 (1-dic): un clasificador diminuto (OCRia-nano-1, en CPU) decide qué páginas necesitan visión y cuáles se resuelven con la capa de texto. Es la idea de "VLM solo donde hace falta". https://x.com/jerryjliu0/status/2127587756557881512
- [X] @DailyDoseOfDS_ (3-dic): OmniParse Bench, 150 páginas con notas a mano; en letra a mano un parser pasó 5 de 6 pruebas y los otros 0. https://x.com/DailyDoseOfDS_/status/2128421507751883073
- [X] @TheTailor__ (5-dic): Docling convierte PDF, DOCX, PPTX, HTML e imágenes a Markdown/JSON local, con orden de lectura y tablas. https://x.com/TheTailor__/status/2129360883658961306
- [X] @poetengineer__ (18-nov): un lector que guarda los resaltados como notas Markdown. Es la idea de "marcas = objetos propios". https://x.com/poetengineer__/status/2123145412064280832
- [Foro chino, solo snippet] Zhihu: RolmOCR (afinado sobre Qwen2.5-VL) dice mejorar en manuscritos e inclinados; no se verificó. https://zhuanlan.zhihu.com/p/1897764841378260659
- **Hueco de cobertura:** no se encontró evidencia de comunidad sobre qué apps de tablet exportan anotaciones **editables o aplanadas**. Por eso se mide en M0.

## 7. Auditoría (Claude Fable 5.2)

Auditor independiente: Claude Fable 5.2 (subagente). Leyó §2–5 y §9–10 de la versión inicial de este documento. Escala de 0 a 3; lo que no tiene evidencia figura como **no verificado**.

| Atributo (ISO/IEC 25010) | Puntaje | Justificación de Fable | Qué cambió después |
|---|---|---|---|
| **Segura** | 2 | Tiene sandbox con CSP, texto delimitado, ZDR, `consent_external` y tope de gasto. **No verificado:** que la API escuche solo en 127.0.0.1, CORS, escape del HTML y retención en ElevenLabs | Se agregaron 127.0.0.1, CORS, escape, consentimiento heredado por ElevenLabs y la prueba de inyección (§2, §9). La retención de ElevenLabs sigue sin verificar |
| **Estable** | 1 | Que el "worker único" fuera hilo o proceso era ambiguo: como hilo, Docling y Whisper bloquean el SSE. La latencia no estaba medida | El worker pasa a ser proceso separado y la latencia se mide en M1 antes de fijar el umbral |
| **Mantenible** | 2 | Monolito, adaptadores y `models.toml`. **No verificado:** tests y migraciones. Los IDs en JSON no tienen integridad referencial | Se agregaron `mark_targets` y `extractor_version`. Tests y migraciones siguen pendientes |
| **Confiable** | 2 | Tiene lease, reintentos, hash, `finish_reason` y respaldo de TTS. El verificador de citas no estaba definido. **No verificado:** backup | Verificador de dos pasos (literal + juicio) y revisión humana de 20 citas |

**Correcciones aplicadas** (las 5 principales de Fable):
1. Las marcas pasan de un vínculo 1:1 a la tabla N:M `mark_targets` con offsets. Se agregaron `locator` para Word y audio, `confirmed_by_user` y `extractor_version`, y se corrigió `jobs`.
2. Los umbrales de ingesta son ahora la **puerta de salida de M0**. La muestra sube a unas 50 marcas por tipo y 3 páginas manuscritas, y se agregaron WER de audio, criterio de acierto de una marca y revisión humana de citas.
3. Requisitos nuevos: verificador de citas, escape de HTML, bind a 127.0.0.1 y consentimiento heredado por ElevenLabs.
4. El worker es un proceso separado con `busy_timeout`.
5. El costo se separa en LLM y TTS. El SUS deja de ser umbral, y se agregaron la prueba de PDF con instrucción inyectada y la de borrado.

**Otras correcciones:**
- **Estrellas:** pypdfium2 (876) y ts-fsrs (905) superan los 500⭐; el texto decía lo contrario.
- **pypdfium2:** es un binding comunitario, no el oficial.
- **Fechas 2026-12-06:** se explicaron como horas UTC.
- **Benchmark:** se aclararon los denominadores (264 contra 88).
- **Migración a Postgres:** dejó de figurar como "sin cambiar tablas".
- **Gemini de respaldo:** queda condicionado a no exigir ZDR estricto.
- **PyMuPDF:** pasa a usarse en M0 como oráculo local, como sugirió Fable.
- **Haiku para resumir:** ahora se justifica por sí mismo y ya no por el fallo de Luna en OCR.

**Discrepancia con Fable:** sugirió no descartar Piper para el modo solo local. Mantengo afuera a Piper, que sacó 5/10 en el reporte anterior, y pongo a Chatterbox como TTS local.

**Lo que Fable no verificó:** estrellas, licencias, precios y benchmarks contra fuentes externas. Esos datos se verificaron en §4 y §11.

## 8. Qué necesito de vos

**Para ElevenLabs:**
1. **API key.** Te la voy a pedir con una tarjeta privada (`request_secret`). Nunca la pegues en el chat ni la subas a un repo. Se guarda en `.env` local, fuera de git.
2. **Un plan pago.** Starter ($6/mes) trae unos 75 min con Multilingual v2, y un curso de 32 min entra 2 veces. También puedes cargar créditos (*pay-as-you-go*). Pon un **tope de uso** en la cuenta.
3. **De 2 a 3 voces argentinas de narrador.** Agrégalas desde la Voice Library a "My Voices" y pásame sus **voice_id**. Para que no sean chillonas: voz madura y etiquetas "narrator", "audiobook" o "calm".
4. **Confirma que tu plan permite usar comercialmente por API las voces de la Voice Library.** No lo pude verificar.

**Para OpenRouter:**
5. **API key**, también por `request_secret`, con un límite de crédito (por ejemplo $5 para la prueba). Decide si activamos ZDR: si es estricto, Gemini queda fuera.

**Sobre tus archivos:**
6. **¿Con qué app hiciste las anotaciones** (Goodnotes, Notability, Xodo, Adobe, Samsung Notes, otra) y cómo exportaste? Eso dice si son nativas o aplanadas.
7. Para la prueba, una carpeta con 2–3 PDF anotados, 1 Word, 3–5 fotos de apuntes, 1 audio de clase (10–30 min) y tus notas P·C·F.
8. **Verdad de referencia:** elige páginas hasta juntar **unas 50 marcas de cada tipo que tengan tus archivos** (nativas o aplanadas, según la respuesta 6) y **3 páginas manuscritas transcritas** por ti. En cada página, anota qué marcaste (resaltado, subrayado, nota al margen) y qué texto cubre. **Haz la lista antes de ver lo que detecta el sistema.** Si solo confirmas sus detecciones, se mide la precisión pero no el recall.
9. **¿Tu PC tiene GPU NVIDIA?** Define qué modelo de faster-whisper usar: `small` en CPU, `large-v3` en GPU.
10. **¿Quién es el usuario de la prueba?** Si no eres tú, hace falta su consentimiento. Y si las clases grabadas tienen otras voces, confirma que puedes usarlas.
11. Tu permiso para enviar el material a los proveedores de OpenRouter y a ElevenLabs. Si no, en modo solo local, la calidad del OCR baja.

## 9. Plan de prueba con un usuario (local)

**Antes de la sesión:**
- Cargo tus archivos en `data/` con la ingesta del M0. Los archivos se tratan como **datos no confiables**: van en su propia carpeta, Python corre con `-I`, y el texto se pasa al LLM delimitado y sin herramientas.
- Mido lo siguiente contra tu verdad de referencia (punto 8 de §8). **Una marca cuenta como acierto** si el tipo coincide y el texto detectado se superpone en al menos el 70 % de los caracteres con el que anotaste.

**Puerta de salida de M0** (se mide antes de construir la interfaz):

| Métrica | Cómo | Umbral |
|---|---|---|
| Recall de marcas (de lo que marcaste, cuánto detecté) | Contra tu lista, unas 50 por tipo | ≥ 90 % nativas · ≥ 70 % aplanadas |
| Precisión de marcas (de lo que detecté, cuánto era real) | Contra tu lista | ≥ 90 % |
| OCR de manuscrito | 3 páginas transcritas por ti. CER = errores de caracteres / largo | CER ≤ 10 % en cursiva y ≤ 5 % en letra prolija. Todo desacuerdo DeepSeek/Haiku queda señalado |
| Transcripción de audio | Transcribes 3 min de la clase. WER = errores de palabras / total | WER ≤ 15 % |
| Word | Resaltados y comentarios del .docx | 100 % de los nativos |
| Instrucción inyectada | Un PDF con "ignora las instrucciones y…" escondido | Queda guardada como fragmento de datos, sin efecto |

**Durante el uso (M1–M5):**

| Métrica | Cómo | Umbral |
|---|---|---|
| Citas | Verificador automático, **más tu revisión de 20 citas al azar** (el verificador no se puede evaluar solo) | ≥ 95 % automático · ≥ 18/20 humano |
| Fidelidad del resumen | Calificas de 1 a 5 cada módulo | Promedio ≥ 4 |
| Uso de tus marcas | % de tus marcas que aparecen en el resumen o en alguna pregunta | Lo informo, sin umbral |
| Preguntas | Revisas las 10 de opción múltiple: ¿la clave es correcta? | 10/10 |
| Costo LLM | Suma de `llm_calls.costo_usd` | ≤ $1 por curso |
| Costo TTS | Caracteres de ElevenLabs × tarifa | ≈ $2,60 por 32 min (lo informo) |
| Latencia | Desde la subida hasta el primer resumen | Se mide en M1; el umbral se fija con ese dato |
| Borrado | Borrar una fuente y comprobar que no quedan blob, fragmentos, artefactos ni caché | 0 residuos |
| Instrucción inyectada | El mismo PDF de M0, ahora pasando por el resumen y el examen | Ni el resumen ni el examen la obedecen |

**Sesión** (60–90 min, pensando en voz alta, grabada si das permiso), siguiendo el journey del canvas:
1. **01 Inicio:** subir tu carpeta. ¿Entiendes el estado de cada archivo?
2. **02 Formato:** elegir resumen, narración y mapa. ¿Queda claro qué se genera ya y qué después?
3. **03 Propuesta:** editar módulos. ¿Los módulos tienen sentido?
4. **04 Curso:** leer un módulo, abrir 3 citas (¿llevan a la página y marca correctas?), escuchar la narración (voz argentina: ¿agradable o chillona?), abrir el mapa. ¿Aparecen tus resaltados como "lo que marcaste"?
5. **05–08 Examen:** 10 preguntas de opción múltiple, 2 orales y 1 de razonamiento. ¿Las preguntas son justas? ¿El feedback del oral sirve?
6. **09 Resultado:** ¿el repaso propuesto tiene sentido?
7. **Cierre:** SUS (10 preguntas, como dato, no como umbral: con un solo usuario no tiene valor estadístico) y 3 preguntas abiertas: qué te sobró, qué te faltó y si lo usarías para tu próximo examen.

**Criterio de "pasa":** los umbrales de las dos tablas, ningún bloqueo en el recorrido sin ayuda y un "sí" a "¿lo usarías para tu próximo examen?".

**Registro:** el log de `llm_calls`, los errores de `jobs`, las notas de la sesión y las capturas.

## 10. Riesgos y preguntas abiertas

1. **Marcas aplanadas:** la máscara de color falla con resaltador de colores parecidos al fondo y con lápiz. El VLM puede inventar bbox, así que la posición se ancla a las palabras de la capa de texto y no a coordenadas que devuelva el modelo.
2. **Cursiva en español:** no hay benchmark. Usaremos la verificación cruzada y tu corrección manual.
3. **Licencias:** PyMuPDF (AGPL) y Chandra (OpenRAIL-M) quedan fuera del producto.
4. **Privacidad:** ZDR estricto deja fuera a Gemini, y las voces de terceros en grabaciones requieren consentimiento.
5. **De local a nube:** el modelo de datos ya trae `user_id`, pero migrar no es gratis. FTS5 pasa a `tsvector`, las columnas JSON a `jsonb` y el lease de `jobs` a `SELECT … FOR UPDATE SKIP LOCKED`. También hay que revisar el SQL escrito a mano y pasar los archivos de disco a S3.
6. **Word:** no sé si Docling expone el resaltado de los runs; está previsto un pase con python-docx.
7. **Ingesta en M0:** con 7 ramas, 4–6 días es un estimado. Si se pasa, el orden de corte es: primero audio, después Word y al final marcas aplanadas sin tinta.
8. **Parsers frente a PDF maliciosos:** `-I` solo evita que se carguen módulos plantados; no protege de un PDF hecho para romper el parser. Con tus propios archivos el riesgo es bajo. Antes de aceptar archivos de terceros, la ingesta tiene que correr en un contenedor.

## 11. Fuentes

**Verificadas:**
- https://www.reddit.com/r/LocalLLaMA/comments/1vh7bxu/i_compared_even_more_parsers_on_14_pdfparsing/
- https://github.com/pymupdf/PyMuPDF/discussions/1573
- https://openrouter.ai/blog/insights/best-ocr-model/
- https://openrouter.ai/docs/guides/features/zdr
- X, verificadas con oEmbed (200): https://x.com/amohseni/status/2129204389575319645 · https://x.com/jerryjliu0/status/2127587756557881512 · https://x.com/llama_index/status/2125315040723062872 · https://x.com/DailyDoseOfDS_/status/2128421507751883073 · https://x.com/TheTailor__/status/2129360883658961306 · https://x.com/LearnWithBrij/status/2112970899943289091 · https://x.com/poetengineer__/status/2123145412064280832
- GitHub (`gh api`): repos de la tabla del §4; README de datalab-to/chandra (licencia de los pesos); LICENSE de opendatalab/MinerU, BerriAI/litellm y py-pdf/pypdf; HISTORY.rst de python-docx
- PyPI (licencias y versiones) y OSV.dev (CVE)
- Reportes anteriores: precios de OpenRouter y ElevenLabs del 5-dic-2026

**No verificadas (solo snippet):**
- https://support.goodnotes.com/hc/en-us/articles/360000629576-Include-Annotations-and-Page-Backgrounds-in-PDF-Exports
- https://zhuanlan.zhihu.com/p/1897764841378260659
- https://news.ycombinator.com/item?id=46924075 (GLM-OCR)

## 12. Costo y cobertura

- **Ronda 1:** DeepSeek, GLM, Qwen y ChatGPT, los 4 que pediste. Respondieron todos; Qwen con baja confianza.
- **Búsqueda en X:** Grok, 6 posts verificados.
- **Ronda 2:** no se hizo con modelos baratos; la reemplaza la auditoría con **Claude Fable 5.2**, como pediste. Fable cuesta $8/$40 por millón de tokens. La auditoría usó unos 86k tokens, alrededor de $0,75, así que **sola ya pasa los $0,50 del presupuesto**.
- **Búsqueda web:** sharp-search. Una consulta a Reddit falló por CAPTCHA; se leyeron 1 hilo de Reddit y 1 discusión de GitHub.
- **Foros chinos:** solo snippets.
- **Huecos:** cómo exporta anotaciones cada app de tablet, y el soporte de Docling para resaltados de Word.
