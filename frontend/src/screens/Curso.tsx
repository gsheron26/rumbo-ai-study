import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, type ArtifactTipo, type Formato } from '../api/index.ts'
import { Link, Status, Topbar } from '../components/common.tsx'
import { ArtifactView } from '../components/ArtifactView.tsx'
import { FragmentCard, fragmentLabel, useSourceMap } from '../components/Fragment.tsx'
import { getDraft } from '../lib/draft.ts'

const TAB_NAMES: Record<Formato, string> = { resumen: 'Resumen', narracion: 'Narración', mapa: 'Mapa mental', diagrama: 'Diagrama', examen: 'Examen', ejemplos: 'Ejemplos' }
const ALL_TABS: ArtifactTipo[] = ['resumen', 'ejemplos', 'narracion', 'mapa', 'diagrama']

export function Curso({ courseId, moduleId }: { courseId: number; moduleId?: number }) {
  const course = useQuery({ queryKey: ['course', courseId], queryFn: () => api.getCourse(courseId) })
  const { data: allSources = [] } = useQuery({ queryKey: ['sources'], queryFn: api.listSources })
  const courseSources = course.data?.source_ids
  const sources = courseSources ? allSources.filter((s) => courseSources.includes(s.id)) : allSources
  const sourceMap = useSourceMap()
  const [unchecked, setUnchecked] = useState<Set<number>>(new Set())
  const formatos = (course.data?.formatos ?? getDraft().formatos).filter((f): f is ArtifactTipo => ALL_TABS.includes(f))
  const [extra, setExtra] = useState<ArtifactTipo[]>([])
  const tabs = [...new Set([...(formatos.length ? formatos : ['resumen' as const]), ...extra])]
  const [tab, setTab] = useState<ArtifactTipo | null>(null)
  const active = tab && tabs.includes(tab) ? tab : tabs[0]
  const [visited, setVisited] = useState<Set<string>>(new Set())

  const modules = course.data?.modules ?? []
  const mod = modules.find((m) => m.id === moduleId) ?? modules[0]
  const idx = mod ? modules.indexOf(mod) : 0
  // Por módulo: abrir una pestaña en otro módulo no debe crear (y pagar) ese formato acá.
  useEffect(() => { setVisited((v) => new Set(v).add(`${mod?.id}:${active}`)) }, [mod?.id, active])

  const sourceIds = unchecked.size ? sources.filter((s) => !unchecked.has(s.id)).map((s) => s.id) : undefined
  const marks = useQuery({ queryKey: ['marks', mod?.id], queryFn: () => api.getMarks(mod!.id), enabled: !!mod })
  const shownMarks = (marks.data ?? []).filter((m) => !unchecked.has(m.source_id))

  if (course.isPending) return <><Topbar /><main className="page"><Status /></main></>
  if (course.error) return <><Topbar /><main className="page"><Status error={course.error} /></main></>

  const toggleSource = (id: number) => {
    const next = new Set(unchecked)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setUnchecked(next)
  }

  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    const next = tabs[(i + d + tabs.length) % tabs.length]
    setTab(next)
    document.getElementById(`tab-${next}`)?.focus()
  }

  return (
    <>
      <Topbar right={<span className="muted small">{course.data.titulo}</span>} />
      <div className="course">
        <aside aria-labelledby="fuentes-h">
          <b id="fuentes-h">Fuentes</b>
          {sources.map((s) => (
            <label key={s.id} className="check">
              <input type="checkbox" checked={!unchecked.has(s.id)} onChange={() => toggleSource(s.id)} disabled={s.status !== 'ready'} />
              <span>{s.filename}{s.status !== 'ready' && <span className="muted small"> · {s.status === 'error' ? 'con error' : 'leyendo…'}</span>}</span>
            </label>
          ))}
          <span className="small muted">Solo uso las fuentes marcadas. Desmarca para enfocarte.</span>
          <Link to="/material" className="small">+ Añadir fuente</Link>
        </aside>

        <main>
          {!mod ? <Status>Este curso no tiene módulos todavía.</Status> : (
            <>
              <div>
                <span className="eyebrow">Módulo {idx + 1} de {modules.length}</span>
                <h1>{mod.titulo}</h1>
              </div>
              <div className="tabs" role="tablist" aria-label="Formatos">
                {tabs.map((t, i) => (
                  <button
                    key={t} id={`tab-${t}`} type="button" role="tab"
                    aria-selected={t === active} aria-controls={`panel-${t}`} tabIndex={t === active ? 0 : -1}
                    onClick={() => setTab(t)} onKeyDown={(e) => onTabKey(e, i)}
                  >
                    {TAB_NAMES[t]}
                    {i > 0 && !visited.has(`${mod.id}:${t}`) && <span className="hint">se crea al abrir</span>}
                  </button>
                ))}
              </div>
              {/* Las pestañas ya abiertas quedan montadas (ocultas) para que el audio no se corte al cambiar. */}
              {tabs.filter((t) => t === active || visited.has(`${mod.id}:${t}`)).map((t) => (
                <section key={`${mod.id}-${t}`} id={`panel-${t}`} role="tabpanel" aria-labelledby={`tab-${t}`} tabIndex={0} hidden={t !== active}>
                  <ArtifactView moduleId={mod.id} tipo={t} sourceIds={sourceIds} />
                </section>
              ))}

              <section className="stack" aria-labelledby="marcas-h">
                <h2 id="marcas-h">Lo que marcaste</h2>
                {marks.isPending ? <span className="muted">Buscando tus marcas…</span>
                  : marks.error ? <span className="st-error" role="alert">No pude cargar tus marcas.</span>
                    : !shownMarks.length ? <span className="muted">No encontré marcas tuyas en el material de este módulo.</span>
                      : shownMarks.map((f) => <FragmentCard key={f.id} fragment={f} label={fragmentLabel(f, sourceMap.get(f.source_id))} />)}
              </section>
            </>
          )}
        </main>

        <aside>
          <b>Tu curso</b>
          <nav aria-label="Módulos" className="stack" style={{ gap: 2 }}>
            {modules.map((m, i) => (
              <Link key={m.id} to={`/curso/${courseId}/m/${m.id}`} className="side-mod" aria-current={m.id === mod?.id ? 'true' : undefined}>
                <span>{i + 1} · {m.titulo}</span>
              </Link>
            ))}
          </nav>
          {ALL_TABS.some((t) => !tabs.includes(t)) && (
            <div className="stack" style={{ marginTop: 12, gap: 6 }}>
              <b>Crear más formatos</b>
              {ALL_TABS.filter((t) => !tabs.includes(t)).map((t) => (
                <button key={t} type="button" className="btn" onClick={() => { setExtra([...extra, t]); setTab(t) }}>+ {TAB_NAMES[t]} de este módulo</button>
              ))}
            </div>
          )}
          <Link to={`/curso/${courseId}/hoy`} className="btn" style={{ marginTop: 'auto', justifyContent: 'center' }}>Mi sesión de hoy</Link>
          <Link to={`/curso/${courseId}/examen`} className="btn primary" style={{ justifyContent: 'center' }}>Ponerme a prueba</Link>
        </aside>
      </div>
    </>
  )
}
