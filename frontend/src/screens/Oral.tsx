import { useEffect, useState } from 'react'
import { api, type AnswerResult, type Criterio } from '../api/index.ts'
import { Link, Status } from '../components/common.tsx'
import { CitaChip } from '../components/Fragment.tsx'
import { useRecorder, type Recording } from '../lib/recorder.ts'
import { NoExam, useExamStep } from './Reto.tsx'

const ICON: Record<Criterio['estado'], string> = { cumple: '✓ Cumple', parcial: '◐ Falta algo', falta: '✕ Falta' }

export function Criterios({ criterios }: { criterios?: Criterio[] }) {
  return (
    <>
      {criterios?.map((c) => (
        <div key={c.nombre} className={`crit ${c.estado}`}>
          <b>{ICON[c.estado]} · {c.nombre}</b>
          {c.evidencia && <span className="small">{c.evidencia}</span>}
          {c.fragment_id && <span className="small">Repasa: <CitaChip fragmentId={c.fragment_id} /></span>}
        </div>
      ))}
    </>
  )
}

export function Oral({ courseId }: { courseId: number }) {
  const { item, items, index, next, save } = useExamStep(courseId, 'oral')
  const rec = useRecorder()
  const [audio, setAudio] = useState<Recording | null>(null)
  const [result, setResult] = useState<AnswerResult | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { setAudio(null); setResult(null); setText(''); setError(null) }, [item?.id])
  if (!item) return <NoExam courseId={courseId} />

  async function send(body: Parameters<typeof api.answer>[1]) {
    setBusy(true)
    setError(null)
    try {
      const r = await api.answer(item.id, body)
      setResult(r)
      setText(r.transcripcion ?? '')
      save(r)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  async function toggle() {
    if (!rec.recording) { setResult(null); return rec.start() }
    const r = await rec.stop()
    setAudio(r)
    send({ audio: r.blob, filename: r.filename })
  }
  const speak = () => {
    speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(item.enunciado)
    u.lang = 'es-AR'
    speechSynthesis.speak(u)
  }
  const mm = `${String(Math.floor(rec.seconds / 60)).padStart(2, '0')}:${String(rec.seconds % 60).padStart(2, '0')}`

  return (
    <>
      <header className="topbar">
        <Link to={`/curso/${courseId}/examen`}>← Salir</Link>
        <b>Práctica oral</b>
        <span className="muted">Pregunta {index + 1} de {items.length}</span>
      </header>
      <main className="page grid2" style={{ maxWidth: 1180 }}>
        <section className="stack" style={{ gap: 18 }}>
          <div className="card stack">
            <span className="eyebrow">Pregunta</span>
            <p style={{ fontSize: 22, fontWeight: 600, margin: 0 }}>{item.enunciado}</p>
            {'speechSynthesis' in window && <button type="button" className="btn soft" style={{ alignSelf: 'start' }} onClick={speak}>Escuchar la pregunta</button>}
          </div>
          <div className="card row">
            <button type="button" className={`rec${rec.recording ? ' on' : ''}`} onClick={toggle} disabled={busy}
              aria-label={rec.recording ? 'Detener grabación' : 'Empezar a grabar tu respuesta'}>
              {rec.recording ? '■' : '●'}
            </button>
            <span aria-live="polite">
              {rec.recording ? <><b>Grabando · {mm}</b> <span className="muted">· tú decides cuándo terminar</span></>
                : busy ? 'Transcribiendo y corrigiendo…' : audio ? 'Grabación lista.' : 'Toca para grabar tu respuesta.'}
            </span>
            {audio && !rec.recording && <audio src={audio.url} controls aria-label="Tu grabación" />}
          </div>
          {rec.error && <p role="alert" className="st-error">{rec.error}</p>}
          <p className="small muted" style={{ margin: 0 }}>Las pausas, los «ehh» y empezar de nuevo no restan. Es práctica: nadie más escucha la grabación.</p>
          {!result && !rec.recording && (
            <form className="stack" onSubmit={(e) => { e.preventDefault(); send({ transcripcion: text }) }}>
              <label className="field">¿Sin micrófono? Escribe tu respuesta
                <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
              </label>
              <button className="btn" style={{ alignSelf: 'start' }} disabled={busy || !text.trim()}>Enviar por escrito</button>
            </form>
          )}
          {result && (
            <form className="stack" onSubmit={(e) => { e.preventDefault(); send({ transcripcion: text }) }}>
              <label className="field">Transcripción · corrige si entendí mal
                <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
              </label>
              <button className="btn" style={{ alignSelf: 'start' }} disabled={busy || text === result.transcripcion}>Volver a corregir con este texto</button>
            </form>
          )}
          {error && <Status error={error} />}
        </section>
        <aside className="stack" aria-labelledby="fb-h">
          <h2 id="fb-h">Feedback por criterio</h2>
          <span className="small muted">Es una guía para mejorar, no una nota.</span>
          {result ? (
            <>
              <p style={{ margin: 0 }}>{result.feedback}</p>
              <Criterios criterios={result.criterios} />
              <div className="row">
                <button type="button" className="btn" onClick={() => { setResult(null); setAudio(null) }}>Intentar de nuevo</button>
                <button type="button" className="btn primary" onClick={next}>{index + 1 < items.length ? 'Siguiente pregunta' : 'Continuar'}</button>
              </div>
            </>
          ) : <span className="muted">Aparece cuando termines de responder.</span>}
        </aside>
      </main>
    </>
  )
}
