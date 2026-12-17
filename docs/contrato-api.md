# Contrato de API v0 (front ↔ back)

Este contrato es la fuente de verdad común para los dos worktrees, y cualquier cambio se coordina aquí.

- **Backend:** `http://127.0.0.1:8000`
- **Frontend:** Vite en `http://127.0.0.1:5173`, que reenvía `/api` al backend.
- **Formato:** JSON en todo el contrato, salvo las subidas, que van como multipart.

## Fuentes
- `POST /api/sources` (multipart: `file`, `consent_external: bool`) → `201 {id, filename, kind, status}`.
  - `kind` ∈ `pdf | docx | image | audio | note`.
  - `status` ∈ `queued | processing | ready | error`.
  - Errores: `413` si supera el límite (`limits.max_upload_mb`, 200 MB por defecto) y `415` si el tipo no está soportado o el contenido no coincide con la extensión.
- `GET /api/sources` → `[{id, filename, kind, status, error?, marks_count}]`
- `GET /api/sources/{id}/file` → el archivo original, para que react-pdf lo muestre.
- `GET /api/sources/{id}/fragments?kind=` → `[{id, kind, page, bbox:[x0,y0,x1,y1] (pt PDF, origen arriba-izq), t_start, t_end, text, color, origin, confidence, confirmed_by_user}]`
- `PATCH /api/fragments/{id}` → `{text?, confirmed_by_user?}`, para corregir a mano.
- `DELETE /api/sources/{id}` → `204`. Borra todo: el blob, los fragmentos, los artefactos y la caché.

## Cursos
- `POST /api/courses` → `{titulo, examen_fecha?, source_ids:[...], formatos:[resumen|narracion|mapa|diagrama|examen]}` → `{id}`
- `POST /api/courses/{id}/proposal` → `{modules:[{id, orden, titulo, fragment_ids}]}` (pantalla Propuesta)
- `PUT /api/courses/{id}/modules` → `[{id?, orden, titulo, fragment_ids}]` (lo que el usuario editó)
- `GET /api/courses/{id}` → `{id, titulo, examen_fecha, formatos, source_ids, modules:[...]}`

## Artefactos (generación perezosa)
- `GET /api/modules/{id}/artifacts/{tipo}[?reintentar=true]` → `{id, estado: pending|running|ready|error, payload?, citas?:[{fragment_id, inicio, fin, verificada: si|no|parcial, oracion}], error?}`.
  - Si el artefacto no existe, o si cambiaron los fragmentos del módulo, lo encola.
  - Si está en `error`, `?reintentar=true` lo vuelve a encolar.
  - En cada cita, `oracion` es el índice de la oración del resumen que respalda.
  - Si la cita no existe literalmente en el fragmento, `inicio` y `fin` son `null` y `verificada` es `no`.
  - Si alguna fuente del módulo no tiene `consent_external`, el artefacto queda en `error` y no se envía nada afuera.
  - `resumen`: el payload es `{markdown}`, sin HTML crudo.
  - `narracion`: el payload es `{audio_url}`, que apunta a `GET /api/artifacts/{id}/audio` (`audio/mpeg`).
  - `mapa`: el payload es `{markdown}`, para markmap.
  - `diagrama`: el payload es `{mermaid}`.

## Examen y repaso
- `GET /api/modules/{id}/items?tipo=mc|oral|razonamiento` → `[{id, tipo, enunciado, opciones?, fragment_id}]`
  - Si el módulo todavía no tiene preguntas, devuelve `[]` y encola el artefacto `examen`. Su avance se sigue con `GET /api/modules/{id}/artifacts/examen` o por SSE.
  - Nunca devuelve la clave ni la rúbrica.
- `POST /api/items/{id}/answer`
  - Pregunta de opción múltiple: `{respuesta}`, con el índice de la opción (desde 0) o su texto.
  - Pregunta de razonamiento: `{respuesta}`, con el texto de la respuesta.
  - Pregunta oral: multipart con `audio`.
  - Respuesta: `{correcta?, feedback, transcripcion?, puntaje?}`. `puntaje` va de 0 a 1 (el modelo califica de 0 a 10 y el backend lo normaliza).
  - Si no hay clave de LLM o falta consentimiento, responde `503`.
- `GET /api/reviews/due` → `[{item_id, due_at}]`
- `PUT /api/reviews/{item_id}` → `{fsrs_state}`. ts-fsrs calcula en el front y el back solo guarda.

## Eventos
- `GET /api/events` (SSE): `{tipo: source|artifact|job, id, status}`
  - Cada evento lleva `id:`. Al reconectar, el navegador manda `Last-Event-ID` y recibe lo que se perdió.
  - Sin ese encabezado, solo llegan eventos nuevos. `?since=0` repite todo.
  - Cuando se borra una fuente llega `status: deleted`.

## Costos
- `GET /api/usage` → `{llm_usd, tts_chars, tope_llm_usd, por_tarea:[{tarea, llamadas, llm_usd, ms_promedio}]}`

## v0.1 (propuesta del frontend, aceptada por el backend en feat/integracion)

Todo es **aditivo**. Implementado en el backend: `source_id` y `GET /api/fragments/{id}`, `[^N]`, `GET /api/modules/{id}/marks`, `POST /api/notes`, `respuesta_correcta` y `fragment_id` en opción múltiple, `criterios` y `nivel`, `{transcripcion}` en el oral y `fsrs_state` en `/reviews/due`. **No implementado todavía** (el backend lo ignora sin error): `?source_ids=` en artefactos (se usan todas las fuentes del módulo), `minutos_dia`, `progress` en SSE y `GET /api/reviews?from=&to=`.

- **Fragmento con su fuente.** Cada fragmento suma `source_id`. Nuevo `GET /api/fragments/{id}` → el mismo objeto de fragmento. Lo usan los chips de cita para abrir la página y el bbox (PDF), saltar a `t_start` (audio) o mostrar el texto (Word, imagen, nota).
- **Dónde va cada cita en el resumen.** En `resumen.markdown`, una cita se escribe `[^N]` justo después de la frase que respalda, donde `N` es la posición en `citas` empezando en 1. El front reemplaza cada `[^N]` por un chip, y si `citas[N-1].verificada` es `no` o `parcial` marca la frase.
- **Marcas del módulo** ("lo que marcaste"). Nuevo `GET /api/modules/{id}/marks` → `[fragmento]` con `kind` ∈ `highlight|underline|strike|ink|handwriting|comment|note`, resuelto con `mark_targets`.
- **Notas P·C·F.** Nuevo `POST /api/notes` → `{pensamiento, cita?, fuente?, fecha}` → `201 {id, filename, kind:"note", status}`. Crea una fuente `note` con un fragmento `note`.
- **Respuesta de opción múltiple.** La respuesta suma `respuesta_correcta` (el texto de la opción correcta) y `fragment_id?`.
- **Feedback por criterio** (oral y razonamiento). La respuesta suma `criterios?: [{nombre, estado: cumple|parcial|falta, evidencia?, fragment_id?}]` y, en razonamiento, `nivel?: por_reforzar|en_camino|solido`.
- **Corregir la transcripción del oral.** `POST /api/items/{id}/answer` acepta además JSON `{transcripcion}` para una pregunta oral: recalifica con el texto corregido sin volver a transcribir.
- **Razonamiento.** Se responde con `{respuesta}` (texto), igual que opción múltiple.
- **Repaso.** `GET /api/reviews/due` suma `fsrs_state` en cada elemento, para que ts-fsrs pueda seguir la tarjeta. Nuevo `GET /api/reviews?from=&to=` *(opcional)* con la misma forma, para "Próximos repasos".
- **Examen del módulo.** `items` se generan con el artefacto `examen`: el front pide `GET /api/modules/{id}/artifacts/examen` y, cuando está `ready`, lee `GET /api/modules/{id}/items`.
- *(opcional)* `progress` (0–100) en los eventos SSE de tipo `source`.
- *(opcional)* `minutos_dia` en `POST /api/courses`.
- *(opcional)* `?source_ids=1,2` en `GET /api/modules/{id}/artifacts/{tipo}`: generar solo con las fuentes marcadas (la columna "Fuentes ☑" del curso). Sin el parámetro, se usan todas.
- *(opcional)* `examen_fecha` y `formatos` en `GET /api/courses/{id}`.

### Aclaraciones v0.1 (cómo lo usa el frontend)
- **SSE:** cada evento va sin nombre (`event:`), y su `data` es el JSON `{tipo, id, status, progress?}`. `EventSource.onmessage` ignora los eventos con nombre.
- **Reintentar:** solo `GET …/artifacts/{tipo}?reintentar=true` vuelve a encolar un artefacto en `error`; el botón Reintentar lo manda. Un `GET` normal no, para que el refetch automático no gaste de nuevo.
- **`PATCH /api/fragments/{id}`:** el front vuelve a leer el fragmento después, así que la respuesta puede ser `204`.
- **Opción múltiple:** `respuesta` es el texto de la opción elegida. Si se acaba el tiempo, se envía `""`.
- **`PUT /api/reviews/{item_id}`:** `fsrs_state` es la tarjeta de ts-fsrs serializada (`due` en ISO 8601), así que el backend toma `due_at` de `fsrs_state.due` sin tener que interpretar ts-fsrs.
- **`POST /api/notes`:** acepta `consent_external` *(opcional)*, igual que una subida.
- *(opcional)* `source_ids` en `GET /api/courses/{id}`: la columna "Fuentes ☑" lista solo esas fuentes. Sin el campo, lista todas.

## v0.2 — flujo por personas (`feat/flujo-personas`)

Todo es **aditivo**. Tests: `backend/tests/test_flujo.py`.

- **Configuración por materia.** `POST /api/courses` acepta además `tipo_examen?: [mc|oral|razonamiento]`, `minutos_dia?`, `preferencia?: leer|escuchar|ver` y `que_entra?` (texto libre, opcional; sin él, la prioridad se infiere del material). `GET /api/courses/{id}` devuelve esos cuatro campos (`null` si no se dieron).
- `GET /api/courses` → `[{id, titulo, examen_fecha}]`, del más nuevo al más viejo. Lo usa "Hoy" como pantalla de inicio.
- `PATCH /api/courses/{id}` → `{examen_fecha?, tipo_examen?, minutos_dia?, preferencia?, que_entra?}`. Solo cambia lo que se manda. Devuelve el curso.
- **Material continuo.** `POST /api/courses/{id}/sources` → `{source_ids}`. Las fuentes que el curso no tenía se convierten en módulos nuevos, al final (propuesta del LLM o un módulo por fuente). **Nunca** se rehace la propuesta del curso: los módulos, ítems y repasos existentes no se tocan. Es idempotente. Devuelve el curso. Conviene mandar solo fuentes en `ready`, porque una fuente que todavía se está leyendo no tiene fragmentos.
- **Sesiones.** `POST /api/courses/{id}/sessions` → `{tipo?: estudio|simulacro, module_id?, nota?, explicacion?}` → `201 {id}`. La `nota` de la última sesión de estudio es el "Retomar" de la próxima. `tipo: simulacro` marca que se hizo un simulacro, y el plan lo usa para espaciar el siguiente.
- **Hoy.** `GET /api/courses/{id}/hoy` →
  ```
  {modo: corto|medio|largo, dias: int|null, sin_habito: bool, minutos, formato: resumen|narracion|mapa,
   retomar: {texto, module_id, propia: bool}, module_id, diagnostico: [module_id], simulacro: bool,
   repaso: {id, tipo, enunciado, opciones?, fragment_id, module_id, fsrs_state} | null,
   modulos: [{id, orden, titulo, nivel: alta|media|baja, senales: [texto], dominio: 0..1|null, sesiones}]}
  ```
  - `modo` según los días al examen: `corto` ≤ 7, `medio` de 8 a 21 y `largo` > 21 o sin fecha. `sin_habito` vale `minutos_dia ≤ 10` (sesiones de 10 min) y se combina con cualquier modo.
  - `corto`: `diagnostico` lista los módulos sin ningún intento (una pregunta por módulo). Después, `module_id` es el módulo con menos dominio, ordenado por `nivel`. `simulacro` es `true` el último día (`dias ≤ 1`).
  - `medio` y `largo`: los módulos van en orden, rotando el menos estudiado, y lo que un simulacro mostró flojo (`dominio < 0.6`) vuelve primero. Hay simulacro cada 4 días (medio) o cada 7 (largo), contando desde el último simulacro o la primera sesión.
  - `nivel` es una **estimación** de la probabilidad de que lo tomen, relativa al curso. Sale de estas señales: notas del alumno del tipo "dicen que toma X", lo que dijo que entra (`que_entra`), la repetición del tema entre fuentes y las marcas del material. `senales` explica de dónde salió.
  - `dominio` es el promedio del último intento de cada ítem del módulo, con cualquier respuesta: diagnóstico, repaso o examen.
  - `repaso`: una tarjeta FSRS vencida **de este curso**, primero las de opción múltiple (se corrigen sin LLM). Nunca trae la clave ni la rúbrica.
- **Intentos.** Cada `POST /api/items/{id}/answer` guarda un intento (`puntaje` 0..1; en opción múltiple, 1 o 0). La respuesta no cambia.
- **Formato `ejemplos`.** `GET /api/modules/{id}/artifacts/ejemplos` devuelve el payload `{markdown}` más `citas`, igual que el resumen, con los mismos `[^N]` y la misma verificación en dos pasos. Por concepto hay un título, una oración que lo define con cita literal (verificada y juzgada) y 1 o 2 oraciones `Ejemplo:` / `Cómo aplicarlo:` **sin cita**: un caso inventado no está literal en el material y no se marca como no respaldado. `ejemplos` también se acepta en `formatos`.
- **Permiso para la IA después de subir.** `GET /api/courses/{id}` devuelve además `sin_consentimiento: bool` (`true` si alguna fuente del curso se subió sin `consent_external`). `POST /api/courses/{id}/consent` marca con permiso todas las fuentes del curso y devuelve el curso. Después conviene rehacer la propuesta (`POST /api/courses/{id}/proposal`): sin permiso quedó un módulo por archivo.
- **Práctica.** `GET /api/modules/{id}/items` devuelve además `respondida: bool` por ítem (tiene al menos un intento). `POST /api/modules/{id}/items/more` → `201 [Item]`: genera 5 preguntas nuevas de opción múltiple y las **agrega** (no toca las existentes ni sus intentos o repasos); el modelo recibe los enunciados que ya existen para no repetirlos. Es síncrono (unos 20 s). `503` si falta permiso o falla el LLM.
- **Propuesta.** El LLM devuelve por módulo `{titulo, desde}` (el fragmento donde empieza) y los módulos son tramos contiguos del material: listar todos los ids cortaba la respuesta con material grande.
- **Puertos.** `ESTUDIO_PORT` cambia el puerto del backend (por defecto 8000) y `API_TARGET` el destino del proxy de Vite (por defecto `http://127.0.0.1:8000`).
