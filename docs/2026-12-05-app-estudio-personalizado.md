# App de estudio "al revés": de tus apuntes a un examen según su tipo

Fecha: 2026-12-05 · Generado con `/investigar`

## 1. Resumen

1. **No construyas primero.**
   - Open Notebook (MIT, 42,5k★) ya convierte tus PDFs, audios y videos en resúmenes con cita y en podcast, según su README.
   - NotebookLM añade mapas mentales, guías de estudio y quizzes, según varios posts en X.
   - Úsalos desde hoy con la plantilla de prompt de abajo.
2. **Lo que no existe y sí vale la pena construir:** (a) tus notas *pensamiento · cita · fecha* como objetos de primera clase, enlazados entre sí; (b) un **motor de examen según su tipo** (opción múltiple, aplicación/caso, oral) con tipo Kahoot y repaso espaciado (FSRS).
3. **Stack recomendado:** Docling + faster-whisper (ingesta), SQLite como única fuente de verdad, ts-fsrs (repaso), Mermaid/markmap (mapas), kokoro-onnx o sherpa-onnx (voz). Video al final, solo con plantillas.
4. **Coincidencias entre modelos:**
   - los 5 piden citas obligatorias por cada afirmación o pregunta;
   - los 5 proponen plantillas fijas en lugar de que escribas prompts;
   - los 5 dejan el video para el final;
   - 4 de 5 proponen FSRS para el repaso.
5. **Confianza: media.** Ingesta, resumen y repaso tienen respaldo de la comunidad y de herramientas maduras. La parte que distingue tu idea (corrección de oral y de preguntas de aplicación con IA) **no está validada**: la comunidad reporta que la nota de un LLM es inconsistente sin una rúbrica corta y sin calibración.

### Lo que puedes hacer hoy, sin programar: plantilla para "resúmeme todo"

Pega esto en NotebookLM, Claude o ChatGPT **después de subir tus fuentes**:

```
Actúa como mi tutor. Usa SOLO las fuentes que subí; si algo no está en ellas, dilo.
1. Mapa del tema: lista los 5–10 conceptos centrales y cómo se relacionan (formato esquema).
2. Resumen por concepto: 3–5 líneas cada uno, con la cita y la fuente/página entre [ ].
3. Mis notas: agrupa mis notas "pensamiento – cita – fecha" por concepto y señala cuáles se contradicen o se complementan.
4. Lagunas: qué conceptos aparecen en el material pero no en mis notas.
5. Examen: mi examen será [oral | opción múltiple | preguntas de aplicación]. Genera 10 preguntas de ese tipo, con la respuesta esperada y la cita que la sostiene. Para oral: pregunta abierta y rúbrica de 3 niveles. Para aplicación: un caso nuevo que obligue a usar el concepto.
```

Revisa tú las preguntas antes de estudiarlas. Un usuario de HN reporta que alrededor del 95 % de sus tarjetas generadas eran correctas, pero no el 100 %, y que editar las preguntas también te ayuda a aprender ([HN](https://news.ycombinator.com/item?id=44020591), [HN](https://news.ycombinator.com/item?id=45790443)).

## 2. Arquitectura recomendada

```
 Fuentes ──► Ingesta ──────────► SQLite (única fuente de verdad) ──► Generadores ──► Práctica
 PDF/libro    Docling (PDF)       fuentes · fragmentos con página/     resumen+cita     Kahoot single-player
 grabación    faster-whisper      timestamp · notas(pensamiento,       Mermaid/markmap  por tipo de examen
 notas P·C·F  parser propio       cita, fecha) · aristas aceptadas ·   guion→TTS        ts-fsrs sobre TODAS
                                  ítems inmutables · reviews           (video: v3)      las respuestas
```

**Fase 0. Sin código:** NotebookLM u Open Notebook más la plantilla de arriba. El objetivo es validar qué formato te sirve de verdad (audio, mapa o quiz) antes de construir.

**Fase 1. Núcleo propio, mínimo:**
- **Ingesta:** Docling para PDF y faster-whisper para audio. Cada fragmento guarda la fuente, la página o el timestamp y los offsets. Una cola procesa **un job pesado a la vez** y valida tamaño y duración.
- **Notas P·C·F:** un formulario o un parser con el esquema fijo `{pensamiento, cita, fecha, fuente}`. Los enlaces entre notas se **sugieren** por similitud de embeddings, pero **solo se guardan si tú los aceptas**. Si se guardaran solos, el grafo se llenaría de ruido (críticas de Grok y DeepSeek).
- **Motor de examen (opción múltiple primero):**
  - Cada ítem nace de un fragmento concreto.
  - La cita se verifica contra el texto normalizado.
  - Los distractores que el propio texto sostiene se descartan con NLI ([patrón usado en EduMCQ y mcq-studio](https://github.com/kclectic0501/mcq-studio)).
  - Tú aceptas o rechazas cada ítem. Un ítem aceptado no se edita: se archiva y se crea otro.
- **Repaso:** ts-fsrs con las cuatro notas Again/Hard/Good/Easy, sobre todas las respuestas y no solo los fallos. Cómo se traduce cada respuesta a una de esas notas queda definido en el código del servidor.
- **UI tipo Kahoot:** de un solo jugador, con temporizador y puntos. No uses la API de Kahoot.
- **Mínimos transversales** (de las críticas de la ronda 2):
  - token de auth aunque la app sea local (los 5 modelos);
  - workers de ingesta con límites de tamaño, tiempo y RAM (DeepSeek, ChatGPT y Grok);
  - exportación a Markdown/JSON y backups (GLM);
  - si el LLM no está disponible, el repaso sigue funcionando (Qwen).
- **Audio barato primero:** la voz del navegador (Web Speech API) ya sirve para que alguien te lea tus apuntes. kokoro-onnx solo si su calidad en español no basta.

**Fase 2:**
- **Preguntas de aplicación:** casos generados por plantilla, con una rúbrica de 3 niveles y descuento por fallas.
- **Mapas:** Mermaid con `securityLevel: 'strict'` y límite de nodos, o markmap.
- **Audio:** un guion corto por tema, leído con kokoro-onnx o sherpa-onnx en local.

**Fase 3 (experimental):**
- **Oral:** grabas tu respuesta, faster-whisper la transcribe y puedes corregir la transcripción. Dos o más evaluaciones independientes revisan la rúbrica **criterio por criterio** (cumple o no cumple), citan frases de tu transcripción y se reconcilian, como en el [experimento de r/Professors](https://www.reddit.com/r/Professors/comments/1q3v71l/fighting_fire_with_fire_scalable_oral_exams_using/). Las pausas no penalizan. Muéstralo como **feedback, no como nota**.
- **Video:** motion-canvas o Manim, solo con plantillas parametrizadas. El LLM nunca escribe código que se ejecute.

## 3. Herramientas existentes

| Repo | ⭐ | Licencia | Último push | Scorecard | CVEs (OSV) | Veredicto |
|---|---|---|---|---|---|---|
| [lfnovo/open-notebook](https://github.com/lfnovo/open-notebook) | 42 505 | MIT | 2026-12-04 | 404 (no verificado) | no verificado (el paquete PyPI `open-notebook` es otro proyecto, de NIST) | **Fase 0 / referencia.** UI y API sin contraseña por defecto. Tiene issues de fiabilidad abiertos |
| [docling-project/docling](https://github.com/docling-project/docling) | 71 492 | MIT | 2026-12-04 | 404 | `{}` en 2.156.0 | **Usar** para ingesta de PDF |
| [SYSTRAN/faster-whisper](https://github.com/SYSTRAN/faster-whisper) | 27 256 | MIT | 2026-11-25 | 404 | `{}` en 1.2.1 | **Usar.** Último release: 2025-10-31 |
| [open-spaced-repetition/ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) | 905 | MIT | 2026-12-05 | 404 | `{}` en 6.0.1 | **Usar** para el repaso |
| [open-spaced-repetition/fsrs4anki](https://github.com/open-spaced-repetition/fsrs4anki) | 4 157 | MIT | 2026-08-14 | — | — | Referencia del algoritmo |
| [mermaid-js/mermaid](https://github.com/mermaid-js/mermaid) | 91 349 | MIT | 2026-12-05 | — | `{}` en 12.4.1 | **Usar** en modo strict |
| [markmap/markmap](https://github.com/markmap/markmap) | 13 336 | MIT | 2026-12-03 | — | — | **Usar** para mapas mentales |
| [thewh1teagle/kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) | 2 954 | MIT | 2026-09-01 | — | — | Voz local (verifica la calidad en español) |
| [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | 16 462 | Apache-2.0 | 2026-12-05 | — | — | Alternativa de voz local, activa |
| [MODSetter/SurfSense](https://github.com/MODSetter/SurfSense) | 17 370 | Apache-2.0 | 2026-12-05 | 404 | — | Alternativa a Open Notebook, más orientada a investigación |
| [motion-canvas/motion-canvas](https://github.com/motion-canvas/motion-canvas) | 20 773 | MIT | 2026-07-02 | — | — | Video en fase 3 |
| [ManimCommunity/manim](https://github.com/ManimCommunity/manim) | 43 539 | MIT | 2026-12-03 | — | — | Video matemático en fase 3 |
| [datalab-to/marker](https://github.com/datalab-to/marker) | 41 190 | Apache-2.0 (código) | 2026-12-04 | — | — | Alternativa a Docling. La licencia de los pesos del modelo no se verificó |

**Descartadas** (no cumplen el criterio de licencia permisiva, actividad en los últimos 6 meses o repo no archivado):
- [CaviraOSS/PageLM](https://github.com/CaviraOSS/PageLM): licencia "Other", sin releases. Es la idea más cercana a la tuya (notas Cornell, quizzes, flashcards), así que sirve **solo como inspiración**.
- [remotion-dev/remotion](https://github.com/remotion-dev/remotion): su LICENSE es propia y de dos niveles. Es gratis para individuos y empresas pequeñas, pero las empresas con fines de lucro de cierto tamaño necesitan una licencia de pago. La propusieron 3 de los 5 modelos.
- [coqui-ai/TTS](https://github.com/coqui-ai/TTS): sin push desde 2024-08. El fork [idiap/coqui-ai-TTS](https://github.com/idiap/coqui-ai-TTS) usa MPL-2.0.
- [rhasspy/piper](https://github.com/rhasspy/piper): archivado. Su sucesor [OHF-Voice/piper1-gpl](https://github.com/OHF-Voice/piper1-gpl) es GPL-3.0.
- [kuzudb/kuzu](https://github.com/kuzudb/kuzu): archivado.
- [hexgrad/kokoro](https://github.com/hexgrad/kokoro): último push en 2025-08.
- [souzatharsis/podcastfy](https://github.com/souzatharsis/podcastfy): último push en 2026-05.
- [rany2/edge-tts](https://github.com/rany2/edge-tts): GitHub la clasifica como licencia "Other" (no estándar; no se revisó su texto) y además envía el texto a Microsoft.

**Salud de los candidatos:**

| Repo | Releases recientes | Contribuidores |
|---|---|---|
| open-notebook | 2026-11-29, 11-04, 10-04 | ≥100 |
| docling | 5 releases entre 2026-11-23 y 12-02 | ≥100 |
| faster-whisper | último 2025-10-31 | 54 |
| ts-fsrs | 5 releases en noviembre de 2026 | 22 |

Los issues abiertos de open-notebook a 2026-12-04 muestran problemas de fiabilidad:
- jobs reintentados que guardan el mismo resultado dos veces;
- filas huérfanas;
- reintentos bloqueados para siempre tras reiniciar un worker.

## 4. Lo que dice la comunidad

### Reddit (añadido tras reconectar sharp-search; hilos abiertos y leídos)

- **[Reddit r/notebooklm] Cómo estudiar con NotebookLM** ([hilo](https://www.reddit.com/r/notebooklm/comments/1q1drfr/best_way_to_use_notebooklm_for_studying_as_a/)):
  - un notebook por materia, con el libro completo;
  - tus propias notas se pueden pasar a fuente con "Convert to source", y así NotebookLM las usa junto al libro. Esto sirve hoy para tus notas P·C·F;
  - se le puede pedir un quiz o un audio limitado a ciertas páginas o a un capítulo;
  - un usuario dice que el Audio Overview es *"Surprisingly good for retention"*.
- **[Reddit r/LocalLLaMA] Video local** ([hilo](https://www.reddit.com/r/LocalLLaMA/comments/1q4hqei/local_selfhosted_alternative_to_notebooklm_for/)):
  - no existe una alternativa local a NotebookLM que genere video narrado;
  - SurfSense y NotebookLlama hacen podcast, pero no video;
  - generar video con WAN tarda *"minutes-per-second on a 3090"*.

  → Confirma dejar el video para el final, hecho con plantillas.
- **[Reddit r/Professors] Examen oral con IA** ([hilo](https://www.reddit.com/r/Professors/comments/1q3v71l/fighting_fire_with_fire_scalable_oral_exams_using/)):
  - mismo experimento que en HN: 13 % prefirió el oral con IA, 57 % prefería un examen escrito y 83 % lo encontró más estresante;
  - pero *"70% agreed it tested their actual understanding"*, el ítem mejor valorado;
  - cómo se corrigió: varios LLM puntúan la transcripción contra una rúbrica, citan frases de la transcripción como evidencia, reconcilian sus diferencias y al final un humano revisa;
  - el profesor avisa que las pausas y los "ehh" no restan puntos;
  - un comentario advierte que en Europa podría chocar con la normativa de privacidad.

  → Diseño para tu modo oral:
  - 2 o más evaluaciones independientes que citen tu transcripción;
  - las pausas no penalizan;
  - el resultado se muestra como feedback.
- **[Reddit r/LocalLLaMA] Un LLM como juez** ([hilo](https://www.reddit.com/r/LocalLLaMA/comments/19dl947/llms_as_a_judge_models_are_bad_at_giving_scores/)):
  - los LLM son malos poniendo notas en escalas numéricas;
  - funciona mejor describir cada nivel, pedir una lista numerada de errores o evaluar sí/no por criterio;
  - el juez LLM debe validarse primero contra evaluación humana.
- **[Reddit r/Anki] Tarjetas generadas por IA** ([hilo](https://www.reddit.com/r/Anki/comments/1hyeu5d/what_is_the_best_method_for_creating_flashcards/)):
  - el comentario más votado sostiene que lo mejor es crear tus propias tarjetas (efecto IKEA);
  - la IA puede alucinar, y generar en lote puede hacerte memorizar mucha información incorrecta;
  - otro usuario dice que la IA a veces omite lo más importante (*"high yield"*);
  - práctica recomendada: trozos de 300 palabras como máximo, con un formato fijo de pregunta y respuesta, revisando el primer lote.

  → Refuerza que tú revises y aceptes cada ítem, y que la app te deje escribir tus propias preguntas.

### Otras fuentes

- **[HN]** Lo que ya existe en abierto genera podcasts desde PDFs, pero ningún proyecto hace podcast y quiz a la vez anclados a tus fuentes. Hay que combinar piezas ([Podcastfy](https://news.ycombinator.com/item?id=41852401), [alternativa abierta a NotebookLM](https://news.ycombinator.com/item?id=41978031), [PDF to Podcast](https://news.ycombinator.com/item?id=40653417)).
- **[HN]** El autor de un clon abierto reconoce que las voces de NotebookLM siguen siendo superiores. Es la opinión del autor, no una evaluación independiente ([HN](https://news.ycombinator.com/item?id=41978031)).
- **[HN]** Tarjetas generadas por LLM:
  - un usuario reporta que alrededor del 95 % son correctas si las revisa antes de importarlas;
  - otros borran las tarjetas débiles;
  - ninguno presenta un estudio controlado ([HN](https://news.ycombinator.com/item?id=44020591)).
- **[HN]** Hay debate sobre el efecto de generación: crear la tarjeta uno mismo ayuda a aprender. La sugerencia es escribir tú la tarjeta y que el LLM la enriquezca ([HN](https://news.ycombinator.com/item?id=45790443)).
- **[HN]** FSRS reduce la carga de repaso según usuarios ([HN](https://news.ycombinator.com/item?id=44020591)).
- **[GitHub]** Patrón para generar opción múltiple anclada a tus fuentes:
  - una cita exacta por pregunta, con número de página;
  - validación de esquema;
  - un juez LLM que revisa respuesta y distractores, aunque el propio autor advierte que *"can still accept ambiguous or incorrect questions"*;
  - NLI para eliminar distractores que el texto en realidad sostiene ([mcq-studio](https://github.com/kclectic0501/mcq-studio), [EduMCQ](https://github.com/OmPatil41105/EduMCQ)).

  mcq-studio tiene 0★: se cita como patrón, no como dependencia.
- **[foro OpenAI] Corregir con rúbrica:** recomiendan que el LLM evalúe cada criterio y que el código sume los puntos. Textual: *"LLMs are not calculators"* ([OpenAI](https://community.openai.com/t/ensuring-gpt-consistently-follows-a-defined-scoring-system-tips-and-best-practices/454333), hilo abierto).
- **[HN] Confianza del LLM:**
  - pedirle al LLM que puntúe su propia confianza es *"completely useless"* según el artículo discutido;
  - un comentario matiza que la frase es demasiado fuerte;
  - el consenso es que hay que calibrar contra un set etiquetado ([HN](https://news.ycombinator.com/item?id=49077443), hilo abierto).
- **[HN] Examen oral con IA** ([HN](https://news.ycombinator.com/item?id=46467677), hilo abierto):
  - en un experimento citado, *"Only 13% preferred the AI oral format"* y *"83% of students found the oral exam framework more stressful than a written exam"*;
  - hubo quejas por la agresividad de la voz del agente.

  → El modo oral debe ser práctica sin presión: tú inicias cada pregunta y recibes feedback, no una nota.
- **[foro chino, solo snippets de búsqueda]** En Zhihu y Juejin, Open Notebook es la alternativa a NotebookLM más citada, y PageLM la más orientada al estudio (notas Cornell, quizzes, flashcards). Las cifras de estrellas que dan varían entre artículos ([Zhihu](https://zhuanlan.zhihu.com/p/2047331331735131816), [Juejin](https://juejin.cn/post/7648481724642181171)).
- **[X]** Posts de los últimos 90 días. Son de cuentas menores o promocionales, sirven como señal de tendencia y no como evidencia de arquitectura:
  - NotebookLM usado para libros propios con podcast, mapas y quizzes ([@Ebrahim_Tech](https://x.com/Ebrahim_Tech/status/2129167215886782929));
  - explicación de su pipeline de PDF a podcast ([@towards_AI](https://x.com/towards_AI/status/2129266186781143229));
  - alternativas abiertas con videos dibujados y quizzes ([@lastusername123](https://x.com/lastusername123/status/2127747648514101642), [@KhalidDevLog](https://x.com/KhalidDevLog/status/2129229307407163397));
  - flashcards con repetición espaciada generadas desde PDFs ([@AnchrsInc](https://x.com/AnchrsInc/status/2129050460334211320));
  - demo de PDF a podcast ([@0xHaadi](https://x.com/0xHaadi/status/2127387167022596358)).

## 5. Comparación de modelos

| Modelo | Propuesta (ronda 1) | Críticas clave (ronda 2) |
|---|---|---|
| Grok | Local-first: Docling, faster-whisper, grafo Kuzu, plantillas versionadas, Manim/Remotion, FSRS | Open Notebook no debe ser el sistema de registro. Una sola SQLite. Enlaces solo si el alumno acepta. Ítems inmutables. FSRS sobre todas las respuestas. Sin TTS en la nube por defecto. Hace falta un set de oro en español antes de oral y video |
| ChatGPT | Next.js, FastAPI, Postgres+pgvector, Celery, LangGraph, Piper/Coqui, Manim | Atar a localhost no basta: hace falta auth y CSRF. Que la cita coincida no prueba que respalde la respuesta. Mostrar la transcripción del oral y permitir corregirla. Modelo canónico propio con adaptador. Video al final |
| DeepSeek | Postgres+pgvector, búsqueda híbrida con reranker, NLI por afirmación, LiteLLM, Remotion | localhost no es una frontera de seguridad (DNS rebinding). Workers de ingesta en sandbox, con límites y sin red. Guardar span y hash de cada cita. Chequeos deterministas de número, negación y entidad además de NLI. La puntuación tipo Kahoot debe calcularse en el servidor y tener una correspondencia explícita con Again/Hard/Good/Easy. Set de oro por tipo de examen |
| GLM | Tauri o SvelteKit, SQLite+sqlite-vec, Kokoro, Mermaid, FSRS; video en v2 | Token de auth siempre. Validar los parámetros de las plantillas Mermaid y de video. Match difuso de la cita, mostrando el fragmento. Exportar a Markdown/JSON y hacer backups. Aislar faster-whisper detrás de una interfaz propia porque lleva 14 meses sin release |
| Qwen | Unstructured, PaddleOCR, Qdrant, Coqui XTTS, Manim | Un solo tipo de examen en v1. Si Ollama cae, degradar con gracia y seguir mostrando el repaso. Mermaid se vuelve ilegible con más de 50–100 nodos. Considerar la voz del navegador (Web Speech API) antes de Kokoro. Dijo que Open Notebook tiene "4,2k estrellas"; en realidad tiene 42,5k |

**Coincidencias (≥3 modelos):**
- Algún Whisper para el audio (5 de 5).
- Docling o PyMuPDF para los PDF (4 de 5; Qwen propuso Unstructured con PaddleOCR).
- Citas obligatorias contra la alucinación (5 de 5).
- Plantillas en vez de prompts del usuario (5 de 5).
- FSRS (4 de 5).
- Mermaid para los mapas (5 de 5).
- Video como lo más riesgoso y para el final (5 de 5).
- El grafo empieza como tablas en una base relacional (3 de 5; Grok propuso Kuzu y Qwen, Neo4j).

**Discrepancias y errores:**
- 3 modelos propusieron Remotion, que tiene licencia no permisiva.
- Qwen, ChatGPT y GLM propusieron Coqui, abandonado.
- Grok propuso Kuzu, archivado.
- Qwen afirma que XTTS es "mejor que piper para esta usabilidad", sin aportar evidencia.

## 6. Auditoría

| Atributo | Puntaje | Evidencia |
|---|---|---|
| **Segura** | **1** | Open Notebook expone la UI en el puerto 8502 y la API en el 5055 sin contraseña por defecto (README). Atarlo a localhost no basta (DNS rebinding y CSRF, señalado por 4 modelos): hace falta auth. Los PDFs subidos son entrada no confiable y abren la puerta a inyección indirecta de prompts (OWASP LLM01). El texto de las fuentes va como dato, nunca como instrucción. Mermaid generado por LLM debe ir en modo `strict` (OSV `{}` en 12.4.1). El código de video no debe generarse con LLM (LLM02/LLM06). Docling, faster-whisper y ts-fsrs dan `{}` en OSV. Scorecard devolvió 404 en todos los repos (no verificado). Las grabaciones orales necesitan cifrado y una política de retención (no hay diseño aún) |
| **Estable** | **2** | Docling y ts-fsrs tienen releases frecuentes. Open Notebook publica releases mensuales. faster-whisper lleva más de un año sin release, aunque tuvo push el 2026-11-25. Sin CHANGELOG revisado: *no verificado* |
| **Mantenible** | **2** | Bus factor sano: ≥100 contribuidores en docling y open-notebook, 54 en faster-whisper, 22 en ts-fsrs. El riesgo está en el diseño: Python, Node, ONNX y Manim son demasiado para una sola persona. Por eso se recorta el alcance por fases |
| **Confiable** | **1** | Ingesta y FSRS: adopción amplia reportada ([HN](https://news.ycombinator.com/item?id=44020591)). La generación de opción múltiple tiene un juez que acepta errores, según su propio autor. La corrección oral y de aplicación con LLM es inconsistente según la comunidad y no hay estudio controlado ([HN](https://news.ycombinator.com/item?id=46467677)). Open Notebook tiene bugs abiertos de duplicados y reintentos. Faltan un set de oro y CI propios |

Escala: 0 = falla o riesgo grave · 1 = débil · 2 = aceptable · 3 = fuerte.

## 7. Riesgos y preguntas abiertas

- **Alucinación en los exámenes:** una pregunta con una cita real puede no estar sostenida por esa cita. Mitigación: tú revisas y aceptas cada ítem, más un set de oro de unas 30 preguntas en español para detectar regresiones al cambiar de modelo.
- **Corrección oral:** sin validar. Plantéalo como feedback formativo.
- **Privacidad y derechos de autor:** los libros y las grabaciones se quedan en tu espacio. Usar TTS o LLM en la nube envía extractos a terceros; hazlo opcional y solo con tu permiso.
- **Hardware:** Docling, Whisper, un LLM local y TTS no caben juntos en un portátil modesto. Usa la cola de un job pesado a la vez, o API para el LLM.
- **Preguntas abiertas:**
  - ¿Qué formato te sirve de verdad? Valídalo en la fase 0 antes de construir video.
  - ¿Cuántas fuentes tienes y en qué idioma?
  - ¿La app es solo para ti o para otros estudiantes? Si es para otros, cambian el auth, la multi-tenencia y lo legal.

## 8. Fuentes

**Verificadas (abiertas y leídas en esta sesión):**
- HN: [44020591](https://news.ycombinator.com/item?id=44020591) · [45790443](https://news.ycombinator.com/item?id=45790443) · [41978031](https://news.ycombinator.com/item?id=41978031) · [46467677](https://news.ycombinator.com/item?id=46467677) · [49077443](https://news.ycombinator.com/item?id=49077443)
- Foro OpenAI: [454333](https://community.openai.com/t/ensuring-gpt-consistently-follows-a-defined-scoring-system-tips-and-best-practices/454333)
- Reddit: [r/notebooklm 1q1drfr](https://www.reddit.com/r/notebooklm/comments/1q1drfr/best_way_to_use_notebooklm_for_studying_as_a/) · [r/LocalLLaMA 1q4hqei](https://www.reddit.com/r/LocalLLaMA/comments/1q4hqei/local_selfhosted_alternative_to_notebooklm_for/) · [r/Professors 1q3v71l](https://www.reddit.com/r/Professors/comments/1q3v71l/fighting_fire_with_fire_scalable_oral_exams_using/) · [r/LocalLLaMA 19dl947](https://www.reddit.com/r/LocalLLaMA/comments/19dl947/llms_as_a_judge_models_are_bad_at_giving_scores/) · [r/Anki 1hyeu5d](https://www.reddit.com/r/Anki/comments/1hyeu5d/what_is_the_best_method_for_creating_flashcards/)
- GitHub:
  - READMEs leídos: [open-notebook](https://github.com/lfnovo/open-notebook) · [mcq-studio](https://github.com/kclectic0501/mcq-studio);
  - metadatos de todos los repos de la sección 3 vía `gh api`;
  - LICENSE de Remotion leída.
- X: los 6 posts de la sección 4 existen (oEmbed respondió 200 para todos). El texto de @lastusername123 y de @towards_AI coincide con el resumen de Grok.

**No verificadas:**
- Solo aparecen en resultados de búsqueda, sin abrir:
  - HN: [41852401](https://news.ycombinator.com/item?id=41852401) · [40653417](https://news.ycombinator.com/item?id=40653417) · [50176082](https://news.ycombinator.com/item?id=50176082);
  - foro OpenAI: [524273](https://community.openai.com/t/trying-to-get-consistancy-with-my-grading-gpt/524273);
  - GitHub: [EduMCQ](https://github.com/OmPatil41105/EduMCQ);
  - foros chinos: [Zhihu](https://zhuanlan.zhihu.com/p/2047331331735131816) · [Juejin](https://juejin.cn/post/7648481724642181171).
- Posts de X: el texto de los otros 4 posts no se contrastó; el de @Ebrahim_Tech está en árabe.
- Que Open Notebook use SurrealDB es una afirmación de Grok y no se verificó.

## 9. Costo y cobertura

- **Modelos:**
  - ronda 1: Grok 4.7 fast, GPT-6 Luna, DeepSeek flash, GLM flash y Qwen 3.7 flash, todos con esfuerzo bajo, los 5 OK;
  - ronda 2: los 5 OK;
  - Grok hizo además la búsqueda en X.
- **Costo:** estimado por debajo de 0,50 USD. Son modelos *flash* o de esfuerzo bajo, con unas 400 palabras de salida por llamada; no se midió exactamente.
- **Reddit:** cubierto en una segunda pasada con sharp-search: 4 búsquedas y 5 hilos leídos (r/notebooklm, r/LocalLLaMA ×2, r/Professors, r/Anki). No se consultaron r/LLMDevs ni r/ChatGPTCoding porque había poco material relevante.
- **Scorecard (OpenSSF):** 404 en todos los repos consultados, así que queda *no verificado*.
- **Foros chinos:** solo snippets de búsqueda, sin abrir los hilos completos.
- **Grupos no consultados:** Stack Overflow y discuss.huggingface.co.
