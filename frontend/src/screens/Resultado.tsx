import { useQuery } from '@tanstack/react-query'
import { api } from '../api/index.ts'
import { Link, Topbar } from '../components/common.tsx'
import { getExam } from '../lib/exam.ts'
import { NoExam } from './Reto.tsx'
import { NIVELES } from './Razonamiento.tsx'

function dayLabel(d: Date, now = new Date()) {
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000)
  if (days <= 0) return `Hoy, ${d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}`
  if (days === 1) return 'Mañana'
  return d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'short' })
}

export function Resultado({ courseId }: { courseId: number }) {
  const exam = getExam(courseId)
  const course = useQuery({ queryKey: ['course', courseId], queryFn: () => api.getCourse(courseId) })
  if (!exam) return <><Topbar /><NoExam courseId={courseId} /></>

  const answered = exam.items.filter((i) => exam.results[i.id])
  const of = (t: string) => answered.filter((i) => i.tipo === t).map((i) => exam.results[i.id])
  const mc = of('mc'), oral = of('oral'), raz = of('razonamiento')
  const crit = oral.flatMap((r) => r.criterios ?? [])
  const lastNivel = raz.at(-1)?.nivel

  const weak = answered.filter((i) => {
    const r = exam.results[i.id]
    return r.correcta === false || (r.puntaje !== undefined && r.puntaje < 0.9) || r.criterios?.some((c) => c.estado !== 'cumple')
  })
  const modTitle = (id: number) => course.data?.modules.find((m) => m.id === id)?.titulo ?? 'Módulo'
  const weakByModule = [...new Set(weak.map((i) => i.moduleId))]

  const groups = new Map<string, number>()
  for (const iso of Object.values(exam.due).sort()) {
    const k = dayLabel(new Date(iso))
    groups.set(k, (groups.get(k) ?? 0) + 1)
  }

  return (
    <>
      <Topbar right={<Link to={`/curso/${courseId}`}>Volver al curso</Link>} />
      <main className="page">
        <div>
          <h1>{weakByModule.length ? `Buen avance. Te faltan ${weakByModule.length} ${weakByModule.length === 1 ? 'tema' : 'temas'} por reforzar.` : 'Muy bien: hoy no fallaste nada.'}</h1>
          <p className="lead">Resultado de hoy</p>
        </div>
        <div className="stats">
          {mc.length > 0 && (
            <div className="card stat"><span className="muted">Opción múltiple</span><b>{mc.filter((r) => r.correcta).length} / {mc.length}</b></div>
          )}
          {oral.length > 0 && (
            <div className="card stat"><span className="muted">Oral · feedback</span><b>{crit.filter((c) => c.estado === 'cumple').length} de {crit.length} criterios</b></div>
          )}
          {raz.length > 0 && (
            <div className="card stat"><span className="muted">Razonamiento</span><b>{NIVELES.find(([id]) => id === lastNivel)?.[1] ?? '—'}</b></div>
          )}
          {!answered.length && <div className="card">No respondiste preguntas en esta sesión.</div>}
        </div>
        <div className="grid2">
          <section className="stack" aria-labelledby="ref-h">
            <h2 id="ref-h">Para reforzar</h2>
            {weakByModule.length ? weakByModule.map((mid) => {
              const its = weak.filter((i) => i.moduleId === mid)
              return (
                <div key={mid} className="card row spread">
                  <div className="stack" style={{ gap: 4, flex: '1 1 300px' }}>
                    <b>{modTitle(mid)}</b>
                    <span className="small muted">{its.length} {its.length === 1 ? 'pregunta' : 'preguntas'} con fallos o criterios sin cumplir.</span>
                    <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                      {its.map((i) => <li key={i.id}>{i.enunciado}</li>)}
                    </ul>
                  </div>
                  <Link to={`/curso/${courseId}/m/${mid}`} className="btn primary">Repasar ahora</Link>
                </div>
              )
            }) : <span className="muted">Nada pendiente.</span>}
          </section>
          <aside className="card stack" aria-labelledby="rep-h" style={{ alignSelf: 'start' }}>
            <h2 id="rep-h">Próximos repasos</h2>
            <span className="small muted">Te los programo según lo que te cuesta recordar.</span>
            {[...groups].map(([k, n]) => (
              <div key={k} className="row spread"><b>{k}</b><span>{n} {n === 1 ? 'pregunta' : 'preguntas'}</span></div>
            ))}
          </aside>
        </div>
      </main>
    </>
  )
}
