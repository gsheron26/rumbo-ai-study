# Modelos y arquitectura para el MVP: resúmenes, narración y video

*Investigación del 5 de diciembre de 2026, con precios leídos ese día. Continúa [2026-12-05-app-estudio-personalizado.md](2026-12-05-app-estudio-personalizado.md) y no reemplaza su arquitectura (Docling, faster-whisper, SQLite, notas P·C·F, FSRS). Solo agrega qué modelos poner en cada pieza.*

## 1. Resumen

1. **Resúmenes y preguntas:** usar un LLM "flash" barato detrás de un adaptador. Los candidatos son **GPT-6 Luna** y **Claude Haiku 5.5**, ambos a $0,10 / $0,50 por millón de tokens. El elegido se decide con una prueba corta sobre tu propio material. Un curso completo cuesta alrededor de **1 centavo** de LLM, así que el precio no decide nada: deciden la fidelidad de las citas, el español y que el JSON salga válido.
2. **Narración:** **Gemini 3.8 Flash-Lite TTS** para lectura y **Gemini 3.8 Flash TTS** para el podcast a dos voces. La lectura cuesta 1,8 ¢/min y el podcast 2,7 ¢/min con el precio de 2027 (hoy rige uno promocional a la mitad). Es lo único con costo relevante, unos $0,60–0,90 por curso. Antes de fijarlo hay que hacer una **prueba de escucha en español**. Como respaldo local, **Chatterbox Multilingual** (MIT, con modelo de español latino).
3. **Video:** **nada de video generativo** (Veo, Kling, Sora). En la fase 2, diapositivas HTML más el audio TTS ya generado, renderizadas a MP4 con **HyperFrames** (Apache-2.0), o con **Manim** (MIT) para matemáticas. El costo es casi solo CPU. El video generativo cuesta de $0,90 a $12 por cada 30 segundos. Los 3 modelos de la crítica coinciden en **sacar el video del primer MVP** y lanzar con resumen, narración, mapa y examen.
4. **Confianza:** alta en la arquitectura y en "video = diapositivas". Media en la elección de LLM y de voz, porque no hay ningún benchmark independiente en español: hay que medirlo con tu material.
5. **Lo primero que hay que construir** es en lo que coinciden los modelos de las rondas 1 y 2: un adaptador por proveedor, una tabla de trabajos (pendiente / listo / falló) con bloqueo, una caché por hash y verificación de citas por fragmento y offset.

## 2. Arquitectura recomendada

```
Subida ─► Docling (PDF→texto por página) ─┐
         faster-whisper (audio→texto+min) ─┼─► SQLite: fragmentos {id, archivo, pág|minuto, texto}
         Notas P·C·F (tal cual) ──────────┘          │
                                                     ▼
Crear curso ─► LLM [adaptador] ─► resumen JSON {frase, fragmento_id, inicio, fin}
                                   └─► verificador: ¿el span existe en el fragmento? sí→guardar · no→1 reintento→omitir con aviso
Abrir pestaña ─► tabla trabajos {tipo, módulo, estado, intentos, locked_until, hash(entrada+modelo+prompt+esquema)}
   ├─ Narración: LLM escribe guion ─► TTS [adaptador] ─► audio (archivo, no en SQLite)
   ├─ Mapa/diagrama: LLM ─► Markdown / Mermaid ─► markmap / Mermaid (estricto) en el cliente
   └─ Video (beta, fuera del camino crítico): guion ─► diapositivas HTML ─► + audio TTS ─► HyperFrames/Manim ─► MP4
Examen ─► LLM ─► preguntas ligadas a fragmento_id (si cambia el fragmento, se invalidan)
```

**Requisitos del MVP** (consenso de la Ronda 2; ver §5):
- La cita debe existir en el fragmento (offset) **y respaldar** la afirmación: un segundo paso barato de verificación (NLI o LLM) y la posibilidad de que el alumno revise la cita.
- El contenido ingerido va delimitado como datos, sin herramientas ni instrucciones. Mermaid, markmap y el HTML de las diapositivas se dibujan en un iframe sandbox con CSP. Versiones fijadas.
- SQLite en modo WAL con `busy_timeout` y **un solo escritor** (el worker de la cola). Restricción única `(hash, tipo, versión)` para no duplicar trabajos.
- Límites de subida (tamaño, páginas, duración, tipo real del archivo) y tope de gasto por usuario y por día.
- Consentimiento por archivo (las grabaciones tienen voces de terceros), borrado completo que incluya derivados y caché, y un **modo solo local**.
- Corrección manual de transcripciones antes de generar el examen.

**Elección por pieza:**

| Pieza | MVP | Alternativa | Por qué |
|---|---|---|---|
| Resumen y preguntas | GPT-6 Luna o Claude Haiku 5.5, según tu prueba | DeepSeek V4.1 Flash ($0,05 / $0,48) | Todos cuestan centavos. Ojo: Haiku 5.5 sube a $0,50 / $2,50 si el prompt pasa de 100K tokens, así que hay que mandar fragmentos por módulo y no el libro entero |
| Contexto largo (libro entero) | Gemini 3.5 Flash-Lite ($0,30 / $2,50, 1M de contexto) | Gemini 3.8 Flash ($0,825 / $4,125) | Es el único uso real documentado: documentos de 1.000–2.000 páginas a 0,86 ¢/página (@amohseni) |
| Narración (lectura) | Gemini 3.8 Flash-Lite TTS | Speechify Simba 3.2 (~$6,6 / M caracteres), Qwen-Audio-3.1-TTS-Plus | #6 en la arena ciega al 23-sep-2026 (CellCog), 101 idiomas, detecta el idioma. Hoy Artificial Analysis pone primero a Qwen-Audio-3.1, que hay que meter en la prueba de escucha |
| Narración con acento argentino (opcional) | ElevenLabs Multilingual v2 ($0,08 / 1K caracteres ≈ $0,08/min) o Flash / v4 Turbo ($0,04/min), con una voz rioplatense de narrador de su Voice Library | Gemini con voice design ("narrador rioplatense, voz grave y pausada"), sin verificar | Multilingual v2 es "estable en long-form". Cuesta 2–4× lo de Gemini: ~$1,30–2,60 por curso de 32 min. Precio leído en https://elevenlabs.io/pricing/api el 5-dic-2026 |
| Podcast a dos voces | Gemini 3.8 Flash TTS | Narración por turnos con otra voz | Diálogo nativo de dos hablantes en una sola petición, #2 en la arena al 23-sep-2026 |
| TTS local / sin nube | Chatterbox Multilingual (MIT) | sherpa-onnx (Apache-2.0) | Tiene modelo de español latino y otro de España. Kokoro trae solo 3 voces en español y depende de espeak-ng (GPL) |
| Mapas y diagramas | Mermaid + markmap | — | Costo cero, editable |
| Video | HyperFrames (HTML→MP4, Apache-2.0) | Manim (MIT) para matemáticas | Determinista y barato. Remotion queda descartado por licencia (ver §3) |
| Transcripción | faster-whisper (local) | — | Ya estaba en el reporte anterior |

**Costo estimado de un curso de 4 módulos** (150 páginas, 32 min de narración, precios de 2027):

| Concepto | Costo |
|---|---|
| LLM: resumen + preguntas, ~120K tokens de entrada y 20K de salida con Luna o Haiku | ~$0,02 |
| Narración: 32 min con Flash-Lite TTS / con Flash TTS | ~$0,58 / ~$0,86 |
| Mapas | $0 |
| Video con diapositivas | CPU, ~$0 |
| **Total** | **~$0,60–0,90** |

Si en vez de diapositivas se usara video generativo, 4 videos de 60 s costarían entre $7 y $96 (revid.ai).

## 3. Herramientas existentes

Se buscaron con `gh api` el 5 de diciembre de 2026. Scorecard es el puntaje OpenSSF; "s/d" significa que la API no tiene datos para ese repo. CVE es la consulta a OSV sobre la **última versión publicada**.

| Repo | ⭐ | Licencia | Último push | Scorecard | CVE (última versión) | Veredicto |
|---|---|---|---|---|---|---|
| heygen-com/hyperframes | 96k | Apache-2.0 | 2026-12-06 | s/d | no verificado (no se consultó npm) | **Usar para video.** 30+ colaboradores y releases diarias (v0.10.15). Ojo: está en versión 0.x, conviene fijar la versión |
| ManimCommunity/manim | 43,5k | MIT | 2026-12-03 | 5.6 | no verificado | Usar solo para videos de matemáticas |
| remotion-dev/remotion | 77,8k | Source-available (no OSI) | 2026-12-05 | s/d | — | **Descartado**: gratis hasta 3 personas; con más, $0,01 por render y un mínimo de $100/mes. `<Player>` cuenta como automatización |
| motion-canvas/motion-canvas | 20,8k | MIT | 2026-07-02 | s/d | — | Débil: la última release es de feb-2025 |
| resemble-ai/chatterbox | 28,5k | MIT | 2026-11-04 | s/d | no verificado | **TTS local de respaldo.** Tiene modelos es-mx-latam y es-es |
| k2-fsa/sherpa-onnx | 16,5k | Apache-2.0 | 2026-12-05 | s/d | no verificado | Runtime local alternativo (10+ colaboradores) |
| k2-fsa/OmniVoice | 17,8k | Apache-2.0 | 2026-11-23 | s/d | no verificado | Clonación multilingüe; la comunidad la describe como monótona |
| microsoft/VibeVoice | 57,7k | MIT | 2026-10-08 | s/d | — | Hace podcast, pero solo 2 idiomas: no sirve para español |
| hexgrad/kokoro | 10,6k | Apache-2.0 | 2025-08-06 | 2.9 | — | **No cumple** la regla de actividad (6 meses). Solo 3 voces en español |
| SYSTRAN/faster-whisper | 27,3k | MIT | 2026-11-25 | s/d | 1.2.1: ninguno | Usar (ya estaba) |
| docling-project/docling | 71,5k | MIT | 2026-12-04 | s/d | 2.156.0: ninguno (versiones viejas tienen GHSA-3cr3-8m4c-fpxw) | Usar la última versión |
| mermaid-js/mermaid | 91,4k | MIT | 2026-12-05 | 6.7 | 12.4.1: ninguno (versiones viejas tienen un DoS en XY charts) | Usar la última versión |
| markmap/markmap | 13,3k | MIT | 2026-12-03 | s/d | markmap-lib 0.18.13: ninguno | Usar |
| fishaudio/fish-speech | 34k | Pesos no comerciales | 2026-11-14 | — | — | Excluido en local. Su API en la nube es otra cosa ($15 / M caracteres) |

## 4. Lo que dice la comunidad

**Resumir documentos largos (pocas fuentes: no se leyó ningún hilo de Reddit sobre esto)**
- [X] @amohseni (5 dic 2026): para expedientes médicos de 1.000–2.000 páginas enruta a Gemini 3.5 Flash-Lite y solo escala a Gemini 4 Hydrogen si hace falta. Le sale 0,86 ¢/página, y un modelo más grande no mejoró la precisión. https://x.com/amohseni/status/2129204389575319645
- [X] @kyle_e_walker (13 nov 2026): en extracción de documentos, los modelos frontera no ganan de forma útil frente a un nivel medio. https://x.com/kyle_e_walker/status/2121352397658243421
- [X] @GREATVVIP (4 dic 2026): su lista corta para resúmenes masivos es Qwen3.7-Flash, Hy4 Flash y GLM-5.3-Flash. Avisa que GPT-5 Nano se retira el 11 de diciembre. https://x.com/GREATVVIP/status/2128822215747449031
- [Foro chino, solo snippet] Zhihu: "para documentos largos, Kimi; para documentos en chino, Tongyi". Es un ranking informal, sin pruebas. https://zhuanlan.zhihu.com/p/2040179738447238708

**TTS / narración**
- [Reddit] r/LocalTextToSpeech, una comparación de 50 TTS (jun 2026). Chatterbox es "probablemente el mejor punto de partida open source gratuito" (7/10 de voz), pero "espera construir bastante alrededor": segmentación, reintentos y silencios. Kokoro "solo lee el texto", 6/10. Gemini TTS saca 8/10 de voz y 6,5/10 de expresión, con 70 idiomas. De ElevenLabs dice que "lo que no es inglés necesita una auditoría más cuidadosa" y que "la factura se convierte en el producto". https://www.reddit.com/r/LocalTextToSpeech/comments/1u3kxxx/my_tts_list_of_2026_all_voices_all_models_and/
- [Reddit] r/LocalLLaMA, "ElevenLabs is killing my budget". Un usuario dice que Gemini Pro TTS "me sonó mejor que ElevenLabs y debería ser más barato". Otro, que VibeVoice tiene "el techo más alto, pero es muy inestable". Chatterbox Multilingual "hace mejor trabajo que ElevenLabs", aunque los fallos vienen del texto y piden limpiarlo antes. https://www.reddit.com/r/LocalLLaMA/comments/1q2sfwx/elevenlabs_is_killing_my_budget_what_are_the_best/
- [HN] Varios usuarios piden que un TTS cambie de idioma "prácticamente palabra por palabra" para ser útil fuera del inglés. Pocket TTS es solo inglés. https://news.ycombinator.com/item?id=46628329
- [X] @ArtificialAnlys (2 dic 2026): Fish Audio S3 Pro queda #1 en pronunciación (95,8 %), a $15 / M caracteres frente a los $40 de Eleven v4 Turbo. **La prueba es en inglés.** https://x.com/ArtificialAnlys/status/2128172393478898103
- [Benchmark] Artificial Analysis: Qwen-Audio-3.1-TTS-Plus, Fish Audio S3 Pro y StepAudio 3 están en la frontera calidad/precio. Kokoro es el más barato ($0,65 / M en Replicate). https://artificialanalysis.ai/text-to-speech/models
- [Blog, fuente secundaria] CellCog sobre Gemini 3.8 TTS:
  - Flash cuesta 1,35 ¢/min y Flash-Lite 0,9 ¢/min hasta el 31-dic-2026; **los precios se duplican el 1-ene-2027**.
  - Arena ciega al 23-sep-2026: Flash TTS queda #2 (1260 Elo) y Flash-Lite #6. La mejor entrada de ElevenLabs está en el puesto #12. Ojo: hoy Artificial Analysis pone primero a Qwen-Audio-3.1-TTS-Plus (1353 Elo).
  - Manejan diálogo de dos voces en una sola petición.
  - Google afirma estar primero en "Mexican Spanish", pero **es un dato del propio vendedor**.
  - https://cellcog.ai/blog/gemini-3-8-flash-tts/ (la página oficial de precios de Google no devolvió texto).

**Video**
- [Índice de precios] revid.ai (26 nov 2026):
  - 30 s de video 720p con audio cuestan entre $0,90 (Grok Imagine 1.5 Lite) y $12 (Veo 3.1).
  - Sora 2 cerró su API el 24-sep-2026.
  - Veo 3.1 salió de la Gemini API; sigue disponible en Google Cloud.
  - https://www.revid.ai/case-studies/ai-video-price-index
- [X] @woodxbt (5 dic 2026): para explainers recomienda repos de código (Manim, Motion Canvas, Remotion, HyperFrames) "en vez de generar cada plano". https://x.com/woodxbt/status/2129306389159772192
- [X] @SoyMenteBinaria (5 dic 2026): flujo en español con ChatGPT, ElevenLabs y Google Flow; admite fallos visuales. https://x.com/SoyMenteBinaria/status/2129351424891076831
- [Docs] FAQ de licencia de Remotion: gratis hasta 3 personas, incluso con automatización. Por encima, "Remotion for Automators" cuesta $0,01 por render con un mínimo de $100/mes. https://www.remotion.dev/docs/license/faq

## 5. Comparación de modelos (R1 propone, R2 critica)

**Ronda 1.** Los modelos baratos propusieron casi todos modelos **de 2025** (Gemini 2.5 Flash, GPT-4o mini, Claude Sonnet 4, Llama 4 Scout, Mixtral). Esos nombres no se usaron como datos: `google/gemini-2.5-flash` ya no aparece en OpenRouter.

| Modelo | LLM propuesto | TTS propuesto | Video propuesto | Notas |
|---|---|---|---|---|
| Grok | Gemini 2.5 Flash (con Haiku 4.5 de respaldo) | Gemini 2.5 Flash TTS, dos voces | Diapositivas HTML + TTS + FFmpeg; "no Veo/Kling/Sora" | Verificación de citas por substring |
| ChatGPT | GPT-4o mini | OpenAI TTS | Veo/Runway bajo demanda o Remotion/FFmpeg | El más genérico |
| DeepSeek | Gemini 2.5 Flash; Pro para el razonamiento | OpenAI mini-tts → ElevenLabs premium | Remotion, sin video generativo | Dice que el TTS domina el costo; propone caché por hash |
| GLM | Gemini 2.0/2.5 Flash | OpenAI TTS; Gemini multi-speaker para el podcast | Remotion + imágenes con Flux | Costo estimado de $1–2 por curso |
| Qwen | Claude Sonnet 4 / Llama 4 Scout vía OpenRouter | ElevenLabs Starter / Coqui XTTS | Posponer; Replicate + FFmpeg | Modelos viejos, y XTTS es no comercial: **baja confianza** |

**Coincidencias (≥3 modelos):**
- sin video generativo en el MVP (Grok, DeepSeek, GLM y Qwen; ChatGPT solo como opción);
- mapas con Mermaid o markmap en el cliente;
- verificación de citas contra el fragmento;
- generación bajo demanda con cola y estados;
- un modelo "flash" barato para el LLM.

**Discrepancias:**
- El TTS: OpenAI frente a Gemini frente a ElevenLabs.
- La herramienta de video: Remotion frente a FFmpeg. Ninguno vio el problema de licencia de Remotion.

**Ronda 2 (crítica de la arquitectura candidata).**

| Modelo | Críticas clave |
|---|---|
| Grok | <ul><li>Verificar la cita por `fragmento_id` + offsets, no por texto literal.</li><li>La tabla de trabajos necesita `intentos`, `locked_until` e idempotencia.</li><li>La caché debe incluir modelo, prompt y esquema en el hash.</li><li>El HTML de las diapositivas es contenido no confiable.</li><li>Agregar un interruptor "solo local".</li><li>Si se reingesta un fragmento, hay que invalidar sus preguntas.</li><li>Fijar 1 voz y no 5.</li><li>Los audios van fuera de SQLite.</li></ul> |
| ChatGPT | <ul><li>Que la cita exista no prueba que respalde la afirmación.</li><li>Tratar el material como datos no confiables, porque puede traer prompt injection.</li><li>SQLite con WAL y una cola con reclamos atómicos.</li><li>La caché debe versionar modelo, prompt y pipeline.</li><li>Topes de costo por usuario.</li><li>Un solo motor de diagramas y uno de video; diferir el video.</li><li>Poder borrar todo, incluidas cachés y backups.</li></ul> |
| DeepSeek | <ul><li>Consentimiento por archivo: las grabaciones tienen voces de terceros.</li><li>Ruta solo local real.</li><li>Mermaid/markmap en un iframe sandbox con CSP.</li><li>La validación por substring es frágil.</li><li>SQLite con un solo escritor, WAL y `busy_timeout`.</li><li>Leases, backoff y una restricción única `(hash, tipo, versión)`.</li><li>Tope de gasto.</li><li>**Sacar el video del MVP.**</li><li>Un set dorado de unos 20 documentos.</li></ul> |

**Coincidencias de la Ronda 2 (los 3 modelos), ya incorporadas:**
1. Video fuera del camino crítico: queda como fase 2.
2. Citas ancladas por fragmento y offset, más una comprobación de relevancia.
3. Cola con lease/bloqueo, idempotencia y reintentos acotados.
4. Clave de caché versionada (modelo, prompt, esquema).
5. Un solo TTS fijo más el respaldo local, en lugar de 5 candidatos.
6. Material ingerido tratado como datos no confiables; renderers en sandbox.
7. Consentimiento, borrado completo y modo solo local.

**Lo que solo dijo uno, y se toma como recomendación:**
- Corrección manual de transcripciones (Grok, DeepSeek).
- Topes de gasto por usuario (ChatGPT, DeepSeek).

## 6. Auditoría (ISO/IEC 25010, de 0 a 3)

| Atributo | Puntaje | Evidencia |
|---|---|---|
| **Segura** | 1 | <ul><li>Mitigaciones definidas (§2, Requisitos del MVP) pero **no verificadas**.</li><li>Última versión sin CVE en docling, mermaid, markmap y faster-whisper (OSV); las versiones viejas sí tienen avisos, así que hay que fijar versiones.</li><li>Riesgos abiertos:<ul><li>libros y grabaciones van a APIs de terceros (OWASP LLM: fuga de datos);</li><li>el HTML que genera el LLM para el video es contenido no confiable;</li><li>prompt injection desde los PDF que sube el usuario.</li></ul></li><li>No se revisaron los términos de uso de datos de cada proveedor.</li><li>Scorecard sin datos en la mayoría de los repos.</li></ul> |
| **Estable** | 2 | <ul><li>Releases frecuentes en HyperFrames, Docling y Mermaid.</li><li>HyperFrames sigue en 0.x.</li><li>Los precios de TTS cambian por fecha (se duplican en 2027) y los modelos se retiran: Sora 2, Veo en la Gemini API, GPT-5 Nano. Por eso hacen falta adaptadores.</li></ul> |
| **Mantenible** | 2 | <ul><li>Bus factor >1 en los repos elegidos (sherpa-onnx 10+, HyperFrames 30+ colaboradores).</li><li>Kokoro y Motion Canvas son débiles por inactividad y quedaron excluidos.</li><li>Un solo desarrollador: conviene un proveedor de LLM y uno de TTS, más un respaldo local.</li></ul> |
| **Confiable** | 1 | <ul><li>No hay benchmark en español ni de fidelidad de citas en estos modelos: falta la prueba propia.</li><li>La comunidad advierte que los TTS locales necesitan bastante código alrededor (reintentos, segmentación).</li><li>Sin datos de uso en producción para HyperFrames en este caso.</li></ul> |

## 7. Riesgos y preguntas abiertas

1. **Precios promocionales:** los de Gemini TTS se duplican el 1-ene-2027, y aun así es barato. Fijar en el código el costo por minuto y avisar si cambia.
2. **Calidad del español:** no está verificada de forma independiente. Prueba propuesta: un guion de módulo (~1.500 palabras con términos técnicos) con Gemini Flash-Lite, Gemini Flash, Qwen-Audio-3.1, Simba 3.2 y Chatterbox; elegir a ciegas.
3. **Fidelidad de citas:** probar Luna y Haiku 5.5 con 20 fragmentos tuyos. Medir el % de citas que pasan el verificador por offset, la validez del JSON y la calidad del español.
4. **Privacidad:** los libros y clases salen a terceros. Antes de lanzar hay que revisar el uso de datos de cada API de pago (y si OpenRouter se usa con enrutamiento "no training"), y ofrecer un modo solo local (Chatterbox + faster-whisper + LLM local).
5. **Copyright:** el usuario sube libros. El uso es personal; no se redistribuye ni se usa para entrenar.
6. **Precios a confirmar:** los de OpenRouter son de su API del 5-dic-2026. GPT-6 Luna y Luna Pro figuran al mismo precio ($0,10 / $0,50), lo que parece raro: confirmarlo en la página de OpenAI. El de Claude Haiku 5.5 sale de la tabla de modelos de Anthropic (caché del 3-nov-2026).

## 8. Fuentes

**Verificadas (abiertas en esta investigación):**
- https://openrouter.ai/api/v1/models (precios de LLM, 5-dic-2026)
- https://cellcog.ai/blog/gemini-3-8-flash-tts/
- https://artificialanalysis.ai/text-to-speech/models
- https://www.revid.ai/case-studies/ai-video-price-index
- https://www.remotion.dev/docs/license/faq
- https://www.reddit.com/r/LocalTextToSpeech/comments/1u3kxxx/my_tts_list_of_2026_all_voices_all_models_and/
- https://www.reddit.com/r/LocalLLaMA/comments/1q2sfwx/elevenlabs_is_killing_my_budget_what_are_the_best/
- https://x.com/woodxbt/status/2129306389159772192
- X, verificadas con oEmbed (200): https://x.com/amohseni/status/2129204389575319645 · https://x.com/kyle_e_walker/status/2121352397658243421 · https://x.com/GREATVVIP/status/2128822215747449031 · https://x.com/ArtificialAnlys/status/2128172393478898103 · https://x.com/SoyMenteBinaria/status/2129351424891076831
- GitHub (`gh api`): heygen-com/hyperframes (README, releases, colaboradores), resemble-ai/chatterbox (README: modelos de español), remotion-dev/remotion, motion-canvas/motion-canvas, ManimCommunity/manim, hexgrad/kokoro, k2-fsa/sherpa-onnx, k2-fsa/OmniVoice, microsoft/VibeVoice, SYSTRAN/faster-whisper, docling-project/docling, mermaid-js/mermaid, markmap/markmap, fishaudio/fish-speech
- https://huggingface.co/hexgrad/Kokoro-82M (VOICES.md: español con 1 voz femenina y 2 masculinas, vía espeak-ng)
- OSV.dev (consultas a la última versión), api.securityscorecards.dev
- Precios de Claude: tabla de modelos de Anthropic (skill claude-api, caché del 3-nov-2026)

**No verificadas (solo snippet de búsqueda):**
- https://news.ycombinator.com/item?id=46628329 (snippet)
- https://zhuanlan.zhihu.com/p/2040179738447238708 (snippet)
- https://www.eesel.ai/blog/gemini-3-8-flash-tts-pricing (snippet; coincide con CellCog)
- https://ai.google.dev/gemini-api/docs/pricing (abierta, pero sin texto)

## 9. Costo y cobertura

- **Modelos R1:** Grok, ChatGPT, DeepSeek, GLM y Qwen. Respondieron los 5; Qwen con baja confianza.
- **Modelos R2:** Grok, ChatGPT y DeepSeek; respondieron los 3. GLM y Qwen se omitieron por costo.
- **Grok en X:** 6 posts, todos verificados.
- **Búsqueda:** sharp-search, con Reddit funcionando.
- **Hilos leídos:** 2 de Reddit sobre TTS. **No se leyó ningún hilo de comunidad sobre resúmenes**; esa parte se apoya en X y en precios.
- **Foros chinos:** solo snippets de Zhihu.
- **Saltado:** la página oficial de precios de Gemini (sin texto) y Scorecard (sin datos en la mayoría de los repos).
- **Gasto:** estimado bajo los $0,50.
