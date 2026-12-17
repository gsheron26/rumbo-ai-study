import { useEffect, useState } from 'react'
import { api, type AnswerResult } from '../api/index.ts'
import { Link, Status } from '../components/common.tsx'
import { Criterios } from './Oral.tsx'
import { NoExam, useExamStep } from './Reto.tsx'

export const NIVELES = [['por_reforzar', 'Por reforzar'], ['en_camino', 'En camino'], ['solido', 'Sólido']] as const

export function Razonamiento({ courseId }: { courseId: number }) {
  const { item, items, index, next, save } = useExamStep(courseId, 'razonamiento')
  const [text, setText] = useState('')
  const [result, setResult] = useState<AnswerResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { setText(''); setResult(null); setError(null) }, [item?.id])
  if (!item) return <NoExam courseId={courseId} />

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      const r = await api.answer(item.id, { respuesta: text })
      setResult(r)
      save(r)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <header className="topbar">
        <Link to={`/curso/${courseId}/examen`}>← Salir</Link>
        <b>Razonamiento</b>
        <span className="muted">Caso {index + 1} de {items.length} · sin tiempo</span>
      </header>
      <main className="page grid2" style={{ maxWidth: 1180 }}>
        <section className="stack" style={{ gap: 18 }}>
          <div className="card stack">
            <span className="eyebrow">Caso nuevo · no está en tus apuntes, pero usa lo que viste</span>
            <p style={{ fontSize: 18, lineHeight: 1.55, margin: 0, whiteSpace: 'pre-wrap' }}>{item.enunciado}</p>
          </div>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); submit() }}>
            <label className="field">Tu respuesta
              <textarea rows={6} required value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <button className="btn primary" style={{ alignSelf: 'start' }} disabled={busy || !text.trim()}>
              {busy ? 'Corrigiendo…' : result ? 'Volver a corregir' : 'Enviar'}
            </button>
          </form>
          {error && <Status error={error} />}
        </section>
        <aside className="stack" aria-labelledby="rub-h">
          <h2 id="rub-h">Rúbrica</h2>
          <div className="row" style={{ gap: 6 }} aria-label="Nivel">
            {NIVELES.map(([id, label]) => (
              <span key={id} className="chip" aria-current={result?.nivel === id ? 'true' : undefined}
                style={result?.nivel === id ? { background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)' } : undefined}>
                {label}
              </span>
            ))}
          </div>
          {result ? (
            <>
              <Criterios criterios={result.criterios} />
              <div className="notice">{result.feedback}</div>
              <button type="button" className="btn primary" onClick={next}>{index + 1 < items.length ? 'Siguiente caso' : 'Ver resultado'}</button>
            </>
          ) : <span className="muted">Aparece cuando envíes tu respuesta.</span>}
        </aside>
      </main>
    </>
  )
}
