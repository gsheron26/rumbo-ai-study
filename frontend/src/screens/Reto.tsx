import { useEffect, useRef, useState } from 'react'
import { api, type AnswerResult, type ItemTipo } from '../api/index.ts'
import { Link, Status } from '../components/common.tsx'
import { CitaChip } from '../components/Fragment.tsx'
import { getExam, nextRoute, record, type Exam } from '../lib/exam.ts'
import { navigate } from '../lib/router.ts'

const COLORS = ['#2F5BD3', '#B45309', '#0F766E', '#6D28D9']
const SHAPES = ['▲', '◆', '●', '■']

/** Estado común de las pantallas de examen: preguntas de un tipo y en cuál vamos. */
export function useExamStep(courseId: number, tipo: ItemTipo) {
  const [exam, setExam] = useState<Exam | null>(() => getExam(courseId))
  const items = exam?.items.filter((i) => i.tipo === tipo) ?? []
  const [index, setIndex] = useState(() => Math.max(0, items.findIndex((i) => !exam?.results[i.id])))
  const item = items[index]
  const next = () => {
    if (index + 1 < items.length) setIndex(index + 1)
    else if (exam) navigate(nextRoute(exam, tipo))
  }
  const save = async (r: AnswerResult) => { if (exam && item) setExam(await record(exam, item, r)) }
  return { exam, items, index, item, next, save }
}

export function NoExam({ courseId }: { courseId: number }) {
  return (
    <main className="page">
      <Status>No hay un examen en curso.</Status>
      <Link to={`/curso/${courseId}/examen`} className="btn primary">Armar un examen</Link>
    </main>
  )
}

export function Reto({ courseId }: { courseId: number }) {
  const { exam, items, index, item, next, save } = useExamStep(courseId, 'mc')
  const [picked, setPicked] = useState<string | null>(null)
  const [result, setResult] = useState<AnswerResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [left, setLeft] = useState(exam?.timer ?? 0)
  const verdict = useRef<HTMLDivElement>(null)
  const timedOut = useRef<number | null>(null) // auto-envío una sola vez por pregunta

  useEffect(() => { setPicked(null); setResult(null); setError(null); setLeft(exam?.timer ?? 0) }, [item?.id, exam?.timer])
  useEffect(() => {
    if (!exam?.timer || picked !== null) return
    if (left <= 0) {
      if (timedOut.current !== item?.id) { timedOut.current = item?.id ?? null; pick('') }
      return
    }
    const t = setTimeout(() => setLeft(left - 1), 1000)
    return () => clearTimeout(t)
  })
  useEffect(() => { if (result) verdict.current?.focus() }, [result])

  if (!exam || !item) return <NoExam courseId={courseId} />
  const correct = Object.values(exam.results).filter((r) => r.correcta).length

  async function pick(opt: string) {
    if (picked !== null) return
    setPicked(opt)
    try {
      const r = await api.answer(item.id, { respuesta: opt })
      setResult(r)
      save(r)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setPicked(null)
    }
  }

  const rightText = result?.respuesta_correcta
  return (
    <div style={{ background: '#17171A', minHeight: '100vh', color: '#fff' }}>
      <main className="quiz">
        <div className="row">
          <Link to={`/curso/${courseId}/examen`} aria-label="Salir del reto" style={{ color: '#fff', textDecoration: 'none', fontSize: 20 }}>✕</Link>
          <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={index + 1} aria-label="Progreso">
            <span style={{ width: `${((index + 1) / items.length) * 100}%` }} />
          </div>
          <span>{index + 1}/{items.length}</span>
        </div>
        <div className="row spread small" style={{ color: '#C9C8C2' }}>
          <span aria-live="polite">{exam.timer ? (picked === null ? `Te quedan ${left} s` : 'Tiempo detenido') : 'Sin tiempo · a tu ritmo'}</span>
          <span>{correct} {correct === 1 ? 'acierto' : 'aciertos'}</span>
        </div>
        <p style={{ fontSize: 20, fontWeight: 600, lineHeight: 1.4, margin: '8px 0' }}>{item.enunciado}</p>
        <div className="answers">
          {(item.opciones ?? []).map((o, i) => {
            const isRight = rightText !== undefined && o === rightText
            const dim = picked !== null && result && !isRight
            return (
              <button
                key={o} type="button" className={`answer${dim ? ' dim' : ''}${isRight ? ' right' : ''}`}
                style={{ background: COLORS[i % 4] }} disabled={picked !== null} onClick={() => pick(o)}
                aria-label={`Opción ${String.fromCharCode(65 + i)}: ${o}`}
              >
                <span aria-hidden="true">{String.fromCharCode(65 + i)} {SHAPES[i % 4]} {isRight ? '✓' : picked === o && result ? '✕' : ''}</span>
                <span>{o}</span>
              </button>
            )
          })}
        </div>
        {picked !== null && !result && <span role="status">Corrigiendo…</span>}
        {error && <p role="alert" style={{ color: '#FCA5A5' }}>No pude enviar tu respuesta: {error}</p>}
        {result ? (
          <>
            <div className="verdict" ref={verdict} tabIndex={-1} style={{ color: 'var(--ink)' }} role="status">
              <b style={{ color: result.correcta ? 'var(--ok)' : 'var(--err)' }}>
                {result.correcta ? 'Correcto' : picked === '' ? `Se acabó el tiempo: era «${rightText}»` : `No exactamente: era «${rightText}»`}
              </b>
              <span>{result.feedback}</span>
              {(result.fragment_id ?? item.fragment_id) && (
                <span className="small">Fuente: <CitaChip fragmentId={result.fragment_id ?? item.fragment_id} /></span>
              )}
            </div>
            <button type="button" className="btn primary" onClick={next} style={{ justifyContent: 'center' }}>Siguiente</button>
          </>
        ) : picked === null && <span className="small" style={{ color: '#C9C8C2' }}>Toca una respuesta. Cada pregunta viene de tu material.</span>}
      </main>
    </div>
  )
}
