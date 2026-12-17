# Decisiones validadas (5 de diciembre de 2026)

- **Plan:** el usuario validó el de `2026-12-05-arquitectura-mvp-backend-frontend.md`.
- **Anotaciones:** se hicieron en una **tablet Samsung** sobre un PDF (probablemente Samsung Notes). No se sabe todavía si exporta las marcas como anotaciones nativas o aplanadas, así que M0 tiene que probar las dos ramas y decir cuál aparece.
- **Voz de ElevenLabs:** `voice_id = MjtZn5tagxL1RO6w9ER5`, con el modelo Multilingual v2. La API key va en `.env` (`ELEVENLABS_API_KEY`) y nunca se versiona.
- **OpenRouter:** la API key va en `.env` (`OPENROUTER_API_KEY`).
- **Pantallas:** las del canvas en `docs/canvas/` (01-Inicio … 10-Resultado). El video queda fuera del MVP, así que la tarjeta "Video animado · BETA" de 03-Formato no se implementa.

# Para producción (6 de diciembre de 2026)

Por ahora probamos en local. Esto queda decidido para cuando vayamos a producción, y no se implementa todavía.

- **Voces de narración:** la app ofrece 2 o 3 voces listas para usar.
  - **Gratis:** la voz del navegador (`speechSynthesis`), solo con voces locales (`localService`). Ya la usa el botón "Escuchar el original" del diálogo de cita (`frontend/src/components/Fragment.tsx`).
  - **Barata:** Gemini TTS.
  - **Pro:** ElevenLabs, la que usa hoy la narración de cada módulo.
- **Cómo:** `tts.synth` (`backend/estudio/tts.py`) pasa a tener un proveedor elegible y guarda cada audio según el texto y la voz, para no pagar dos veces el mismo. La usan la narración del módulo y, si hace falta, el botón de la cita.
- **Pendiente de decidir antes de usar Gemini:** si exigimos que el proveedor no guarde ningún dato (ZDR estricto), Gemini queda fuera, porque Google puede guardar hasta 90 días lo que marquen sus filtros (ver `2026-12-05-arquitectura-mvp-backend-frontend.md`).
- **Consentimiento:** ninguna voz externa se usa con fuentes sin `consent_external`.
