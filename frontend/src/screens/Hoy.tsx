// Pantalla de inicio cuando ya hay un curso: retomar → una pregunta → un bloque → pará y explicá → nota de cierre.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type AnswerResult, type ArtifactTipo, type Hoy as HoyT, type Item } from '../api/index.ts'
import { Link, Status, Topbar } from '../components/common.tsx'
import { ArtifactView, useArtifact } from '../components/ArtifactView.tsx'
import { CitaChip } from '../components/Fragment.tsx'
import { useRecorder, type Recording } from '../lib/recorder.ts'
import { schedule } from '../lib/review.ts'
import { navigate } from '../lib/router.ts'

const LAST = 'rumbo.curso'
export const lastCourse = () => { try { return Number(localStorage.getItem(LAST)) || null } catch { return null } }

const NIVEL = { alta: 'Alta', media: 'Media', baja: 'Baja' }

function modoTexto(h: HoyT) {
  const faltan = h.dias === null ? 'Sin fecha de examen' : h.dias < 0 ? 'El examen ya pasó' : h.dias === 1 ? 'Falta 1 día' : `Faltan ${h.dias} días`
  const plan = h.modo === 'corto'
    ? 'Modo corto: un diagnóstico de unas 5 preguntas, y después solo lo que fallaste, empezando por lo que es más probable que tomen.'
    : `Modo ${h.modo}: estudiás un módulo por día, repasás lo que vence y cada ${h.modo === 'medio' ? '4' : '7'} días hacés un simulacro.`
  return `${faltan}. ${plan}${h.sin_habito ? ' Sesiones cortas de 10 minutos: hacé solo esto y listo.' : ''}`
}

export function Hoy({ courseId }: { courseId: number }) {
  const qc = useQueryClient()
  const course = useQuery({ queryKey: ['course', courseId], queryFn: () => api.getCourse(courseId) })
  const hoy = useQuery({ queryKey: ['hoy', courseId], queryFn: () => api.hoy(courseId) })
  const courses = useQuery({ queryKey: ['courses'], queryFn: api.listCourses })
  useEffect(() => { try { localStorage.setItem(LAST, String(courseId)) } catch { /* sin storage */ } }, [courseId])
  // shortcut: un módulo cuyo examen falla se salta solo en esta visita; al recargar se vuelve a intentar.
  const [skipped, setSkipped] = useState<number[]>([])
  // Mientras hay una ronda en curso queda montada aunque "hoy" cambie (el diagnóstico se vacía con el primer intento).
  const [quiz, setQuiz] = useState<'diag' | 'libre' | null>(null)
  const endQuiz = (skip: number[]) => { setSkipped([...skipped, ...skip]); setQuiz(null); refresh() }
  const refresh = () => qc.invalidateQueries({ queryKey: ['hoy', courseId] })

  const right = (
    <>
      {(courses.data?.length ?? 0) > 1 && (
        <select aria-label="Materia" value={courseId} onChange={(e) => navigate(`/curso/${e.target.value}/hoy`)}>
          {courses.data!.map((c) => <option key={c.id} value={c.id}>{c.titulo}</option>)}
        </select>
      )}
      <Link to="/nuevo" className="btn">+ Nueva materia</Link>
    </>
  )
  if (hoy.isPending || course.isPending) return <><Topbar right={right} /><main className="page"><Status /></main></>
  if (hoy.error || course.error) return <><Topbar right={right} /><main className="page"><Status error={hoy.error ?? course.error} /></main></>
  const h = hoy.data
  const diag = h.diagnostico.filter((id) => !skipped.includes(id))
  const mod = course.data.modules.find((m) => m.id === h.module_id)
  const titles = new Map(course.data.modules.map((m) => [m.id, m.titulo]))
  const next = course.data.modules[(course.data.modules.findIndex((m) => m.id === h.module_id) + 1) % course.data.modules.length]

  return (
    <>
      <Topbar right={right} />
      <main className="page">
        <div>
          <span className="eyebrow">Hoy · {course.data.titulo}</span>
          <h1>{h.sin_habito ? '10 minutos y listo' : 'Tu sesión de hoy'}</h1>
          <p className="lead">{modoTexto(h)}</p>
        </div>

        {course.data.sin_consentimiento && <Permiso courseId={courseId} />}

        <section className="card stack" aria-labelledby="retomar-h">
          <h2 id="retomar-h" style={{ margin: 0 }}>Retomar</h2>
          <p style={{ margin: 0 }}>{h.retomar.texto}</p>
          <span className="small muted">{h.retomar.propia ? 'Tu nota de la sesión anterior.' : 'Nota automática: todavía no dejaste una.'}</span>
        </section>

        {h.simulacro && (
          <section className="card row spread" style={{ borderColor: 'var(--warn-line)', background: 'var(--warn-soft)' }}>
            <span><b>Hoy toca simulacro.</b> Lo que falles reordena el plan de los próximos días.</span>
            <Link to={`/curso/${courseId}/examen`} className="btn primary">Hacer el simulacro</Link>
          </section>
        )}

        {quiz === 'diag' || (quiz === null && diag.length > 0) ? (
          <Practica key="diag" diagnostico moduleIds={diag} titles={titles} onStart={() => setQuiz('diag')} onDone={endQuiz} />
        ) : h.repaso ? (
          <section className="card stack" aria-labelledby="repaso-h">
            <h2 id="repaso-h" style={{ margin: 0 }}>Primero, una pregunta <span className="small muted" style={{ fontWeight: 400 }}>· de lo que ya viste</span></h2>
            <Pregunta key={h.repaso.id} item={h.repaso} prev={h.repaso.fsrs_state} />
          </section>
        ) : null}

        {mod && diag.length === 0 && (
          <Bloque key={`b${mod.id}`} moduleId={mod.id} titulo={mod.titulo} formato={h.formato} minutos={h.sin_habito ? 10 : null} />
        )}

        {mod && quiz !== 'diag' && diag.length === 0 && (quiz === 'libre' ? (
          <Practica key={`p${mod.id}`} moduleIds={[mod.id]} titles={titles} onStart={() => {}} onDone={endQuiz} />
        ) : (
          <section className="card row spread">
            <span><b>Practicá con preguntas</b> <span className="muted">· 5 de este módulo, y al final repasás lo que fallaste.</span></span>
            <button type="button" className="btn" onClick={() => setQuiz('libre')}>Practicar 5 preguntas</button>
          </section>
        ))}

        {mod && <Cierre key={`c${mod.id}`} courseId={courseId} moduleId={mod.id} nextTitle={next?.titulo} onSaved={refresh} />}

        <Plan h={h} />
        <SumarMaterial courseId={courseId} sourceIds={course.data.source_ids ?? []} />
        <Link to={`/curso/${courseId}${mod ? `/m/${mod.id}` : ''}`}>Ver el curso completo →</Link>
      </main>
    </>
  )
}

/** Una pregunta: opción múltiple o abierta. Se programa con FSRS al responder (no cuenta como acierto si falla). */
function Pregunta({ item, prev = null, onAnswered }: { item: Item; prev?: unknown; onAnswered?: (r: AnswerResult) => void }) {
  const [text, setText] = useState('')
  const send = useMutation({
    mutationFn: (respuesta: string) => api.answer(item.id, item.tipo === 'oral' ? { transcripcion: respuesta } : { respuesta }),
    onSuccess: (r) => {
      onAnswered?.(r)
      api.putReview(item.id, schedule(prev, r)).catch(() => { /* el repaso se reintenta la próxima vez */ })
    },
  })
  const r = send.data
  return (
    <div className="stack">
      <p style={{ margin: 0, fontWeight: 600 }}>{item.enunciado}</p>
      {item.tipo === 'mc' ? (
        <div className="stack" style={{ gap: 6 }}>
          {(item.opciones ?? []).map((o) => (
            <button key={o} type="button" className="btn" style={{ justifyContent: 'flex-start', textAlign: 'left' }}
              aria-pressed={send.variables === o} disabled={send.isPending || !!r} onClick={() => send.mutate(o)}>
              {r?.respuesta_correcta === o ? '✓ ' : send.variables === o && r ? '✕ ' : ''}{o}
            </button>
          ))}
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); send.mutate(text) }}>
          <textarea rows={3} value={text} disabled={!!r} onChange={(e) => setText(e.target.value)} aria-label="Tu respuesta" />
          {!r && <button className="btn primary" disabled={!text.trim() || send.isPending}>{send.isPending ? 'Corrigiendo…' : 'Responder'}</button>}
        </form>
      )}
      {send.error && <span role="alert" className="st-error">No pude corregirla: {send.error.message}</span>}
      {r && (
        <div role="status" className="stack" style={{ gap: 4 }}>
          <b style={{ color: (r.correcta ?? (r.puntaje ?? 0) >= 0.5) ? 'var(--ok)' : 'var(--err)' }}>
            {r.correcta === true ? 'Correcto' : r.correcta === false ? `No: era «${r.respuesta_correcta}»` : `Puntaje ${Math.round((r.puntaje ?? 0) * 10)}/10`}
          </b>
          {r.feedback && <span>{r.feedback}</span>}
          {(r.fragment_id ?? item.fragment_id) && <span className="small">Dónde está: <CitaChip fragmentId={r.fragment_id ?? item.fragment_id} /></span>}
        </div>
      )}
    </div>
  )
}

/** El permiso para la IA se pide al subir y es fácil pasarlo por alto: sin él no hay resúmenes, mapas ni preguntas. */
function Permiso({ courseId }: { courseId: number }) {
  const qc = useQueryClient()
  const grant = useMutation({
    mutationFn: () => api.grantConsent(courseId),
    // Sin permiso la propuesta fue "un módulo por archivo": se rehace con la IA y el alumno la revisa.
    onSuccess: () => { qc.removeQueries({ queryKey: ['proposal', courseId] }); navigate(`/curso/${courseId}/propuesta`) },
  })
  return (
    <section className="card stack" role="alert" style={{ borderColor: 'var(--warn-line)', background: 'var(--warn-soft)' }}>
      <b>Tu material se subió sin permiso para usar la IA.</b>
      <span>Por eso no puedo armar módulos, resúmenes, mapas, audios ni preguntas. Si lo permitís, el texto se envía a servicios de IA externos (sin que lo guarden) y rehago la propuesta de módulos.</span>
      <div className="row">
        <button type="button" className="btn primary" disabled={grant.isPending} onClick={() => grant.mutate()}>
          {grant.isPending ? 'Guardando…' : 'Permitir IA para este material'}
        </button>
        {grant.error && <span className="st-error">No pude guardarlo: {grant.error.message}</span>}
      </div>
    </section>
  )
}

const RONDA = 5
type Resultado = { item: Item; r: AnswerResult }

/** Rondas de 5 preguntas de opción múltiple: primero las que nunca respondió; si se acaban, pide 5 nuevas.
 *  Al final repasa lo que falló con la respuesta y dónde está. En modo corto, la primera ronda es el diagnóstico. */
function Practica({ moduleIds, titles, diagnostico = false, onStart, onDone }: {
  moduleIds: number[]; titles: Map<number, string>; diagnostico?: boolean; onStart: () => void; onDone: (skipped: number[]) => void
}) {
  const [mods] = useState(moduleIds)
  const porModulo = Math.max(1, Math.ceil(RONDA / mods.length))
  const [mi, setMi] = useState(0)
  const [enModulo, setEnModulo] = useState(0)
  const [seen, setSeen] = useState<number[]>([])
  const [res, setRes] = useState<Resultado[]>([])
  const [current, setCurrent] = useState<Item | null>(null)
  const [skipped, setSkipped] = useState<number[]>([])
  const [fin, setFin] = useState(false)
  const [visitados, setVisitados] = useState(0)
  const mid = mods[Math.min(mi, mods.length - 1)]
  // Las preguntas de un módulo se crean al pedirlas (10-20 s cada uno): se piden todas al empezar para no esperar en cada "Siguiente".
  useEffect(() => { mods.forEach((m) => { api.getArtifact(m, 'examen').catch(() => { /* se reintenta al llegar */ }) }) }, [mods])
  const exam = useArtifact(mid, 'examen', undefined, !fin)
  const items = useQuery({ queryKey: ['items', mid, 'mc'], queryFn: () => api.getItems(mid, 'mc'), enabled: !fin && exam.data?.estado === 'ready' })
  const more = useMutation({ mutationFn: () => api.moreItems(mid), onSuccess: () => items.refetch() })
  const shown = current ?? items.data?.find((i) => !i.respondida && !seen.includes(i.id))

  // Una ronda son 5 preguntas aunque haya más módulos; la próxima ronda sigue desde el módulo donde quedó.
  const nextModule = () => {
    setMi((mi + 1) % mods.length)
    setEnModulo(0)
    setVisitados(visitados + 1)
    if (visitados + 1 >= mods.length) setFin(true)
  }
  const siguiente = () => {
    if (current) setSeen([...seen, current.id])
    setCurrent(null)
    if (enModulo + 1 >= porModulo) nextModule()
    else setEnModulo(enModulo + 1)
    if (res.length >= RONDA) setFin(true)
  }
  const otraRonda = () => { setVisitados(0); setRes([]); setFin(false); more.reset() }
  // Si acertó, pasa sola a la siguiente; si falló, espera a que lea la explicación.
  const acerto = current !== null && res.at(-1)?.r.correcta === true
  useEffect(() => {
    if (!acerto) return
    const t = setTimeout(siguiente, 1200)
    return () => clearTimeout(t)
  }, [acerto, current]) // eslint-disable-line react-hooks/exhaustive-deps

  if (fin) {
    const mal = res.filter((x) => x.r.correcta === false)
    return (
      <section className="card stack" aria-labelledby="prac-h">
        <h2 id="prac-h" style={{ margin: 0 }}>Repaso de esta ronda</h2>
        <p style={{ margin: 0 }}>{res.length ? <>Acertaste <b>{res.length - mal.length} de {res.length}</b>.</> : 'No respondiste preguntas en esta ronda.'}
          {' '}<span className="muted">Todo queda guardado: lo que fallaste vuelve en tus repasos de los próximos días.</span></p>
        {mal.map(({ item, r }) => (
          <div key={item.id} className="stack" style={{ gap: 4, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
            <span style={{ fontWeight: 600 }}>{item.enunciado}</span>
            <span>Era: <b>«{r.respuesta_correcta}»</b></span>
            {r.feedback && <span className="small">{r.feedback}</span>}
            {(r.fragment_id ?? item.fragment_id) && <span className="small">Dónde está: <CitaChip fragmentId={r.fragment_id ?? item.fragment_id} /></span>}
          </div>
        ))}
        <div className="row">
          <button type="button" className="btn primary" onClick={otraRonda}>Otra ronda de 5</button>
          <button type="button" className="btn" onClick={() => onDone(skipped)}>{diagnostico ? 'Ver mi plan' : 'Listo'}</button>
        </div>
      </section>
    )
  }

  return (
    <section className="card stack" aria-labelledby="prac-h">
      <h2 id="prac-h" style={{ margin: 0 }}>{diagnostico ? 'Diagnóstico' : 'Práctica'} · pregunta {Math.min(res.length + (current ? 0 : 1), RONDA)} de {Math.min(RONDA, porModulo * mods.length)}</h2>
      {diagnostico && <span className="small muted">Unas preguntas para saber qué ya sabés. Después estudiás solo lo que falles.</span>}
      <span className="eyebrow">{titles.get(mid)}</span>
      {exam.data?.estado === 'error' && !items.data?.length ? (
        <span className="st-error" role="alert">No pude armar las preguntas de este módulo{exam.data.error ? ` (${exam.data.error})` : ''}.
          {' '}<button type="button" className="link" onClick={() => { setSkipped([...skipped, mid]); nextModule() }}>Saltar</button></span>
      ) : !items.data ? <Status>Preparando las preguntas… (menos de 1 min)</Status>
        : !shown ? (
          <div className="stack">
            <span>Ya respondiste todas las preguntas de este módulo.</span>
            <div className="row">
              <button type="button" className="btn primary" disabled={more.isPending} onClick={() => more.mutate()}>
                {more.isPending ? 'Creando preguntas nuevas… (unos 20 s)' : 'Generar 5 preguntas más'}
              </button>
              <button type="button" className="btn" disabled={more.isPending} onClick={nextModule}>Seguir</button>
            </div>
            {more.error && <span className="st-error" role="alert">No pude crearlas: {more.error.message}</span>}
            {more.data && !more.data.length && <span className="muted">No salieron preguntas nuevas. Probá de nuevo o seguí.</span>}
          </div>
        ) : (
          <>
            <Pregunta key={shown.id} item={shown} onAnswered={(r) => { if (!res.length) onStart(); setCurrent(shown); setRes([...res, { item: shown, r }]) }} />
            {current && (acerto ? <span className="muted" role="status">Bien. Pasando a la siguiente…</span>
              : <button type="button" className="btn primary" onClick={siguiente}>Siguiente</button>)}
          </>
        )}
    </section>
  )
}

function Bloque({ moduleId, titulo, formato, minutos }: { moduleId: number; titulo: string; formato: ArtifactTipo; minutos: number | null }) {
  const [tipo, setTipo] = useState<ArtifactTipo>(formato)
  const [left, setLeft] = useState<number | null>(null)
  useEffect(() => {
    if (!left) return
    const t = setTimeout(() => setLeft(left - 1), 1000)
    return () => clearTimeout(t)
  }, [left])
  const NAMES: Record<string, string> = { resumen: 'Leer', narracion: 'Escuchar', mapa: 'Ver el mapa', ejemplos: 'Ejemplos concretos' }
  return (
    <section className="stack" aria-labelledby="bloque-h">
      <div className="row spread">
        <div>
          <span className="eyebrow">Tu bloque de hoy</span>
          <h2 id="bloque-h" style={{ margin: 0 }}>{titulo}</h2>
        </div>
        {minutos && (left === null
          ? <button type="button" className="btn soft" onClick={() => setLeft(minutos * 60)}>Empezar {minutos} min</button>
          : <span className="chip" role="timer" aria-live="off">{left ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '¡Listo! Ya cumpliste'}</span>)}
      </div>
      <div className="row" role="group" aria-label="Formato del bloque">
        {[...new Set([formato, 'ejemplos' as const])].map((t) => (
          <button key={t} type="button" className="btn" aria-pressed={tipo === t} onClick={() => setTipo(t)}>{NAMES[t] ?? t}</button>
        ))}
      </div>
      <ArtifactView moduleId={moduleId} tipo={tipo} />
    </section>
  )
}

/** "Pará y explicá" (2 frases, escritas o grabadas) + nota de cierre: lo que se guarda es el "Retomar" de mañana. */
function Cierre({ courseId, moduleId, nextTitle, onSaved }: { courseId: number; moduleId: number; nextTitle?: string; onSaved: () => void }) {
  const [explicacion, setExplicacion] = useState('')
  const [audio, setAudio] = useState<Recording | null>(null)
  const [comparar, setComparar] = useState(false)
  const [nota, setNota] = useState(nextTitle ? `Mañana sigo con: ${nextTitle}.` : '')
  const rec = useRecorder()
  const save = useMutation({
    mutationFn: () => api.createSession(courseId, { module_id: moduleId, nota: nota.trim() || undefined,
      explicacion: explicacion.trim() || (audio ? '(explicación grabada)' : undefined) }),
  })
  async function toggleRec() {
    if (!rec.recording) return rec.start()
    setAudio(await rec.stop())
  }
  return (
    <>
      <section className="card stack" aria-labelledby="explica-h">
        <h2 id="explica-h" style={{ margin: 0 }}>Pará y explicá</h2>
        <span className="small muted">Sin mirar: contá la idea principal en 2 frases, escribiendo o en voz alta.</span>
        <textarea rows={2} value={explicacion} onChange={(e) => setExplicacion(e.target.value)} aria-label="Tu explicación en 2 frases" />
        <div className="row">
          <button type="button" className="btn" onClick={toggleRec} aria-pressed={rec.recording}>
            {rec.recording ? `■ Detener · ${rec.seconds} s` : '● Decirlo en voz alta'}
          </button>
          {audio && <audio src={audio.url} controls aria-label="Tu explicación grabada" />}
          {rec.error && <span className="st-error small">{rec.error}</span>}
          <button type="button" className="btn soft" disabled={!explicacion.trim() && !audio} onClick={() => setComparar(true)}>Listo, comparar</button>
        </div>
        {comparar && <span role="status">Ahora mirá el bloque de arriba y sus citas: ¿te faltó algo? Eso es lo que más conviene repasar.</span>}
      </section>
      <section className="card stack" aria-labelledby="cierre-h">
        <h2 id="cierre-h" style={{ margin: 0 }}>Nota para la próxima <span className="small muted" style={{ fontWeight: 400 }}>(opcional)</span></h2>
        <textarea rows={2} value={nota} onChange={(e) => setNota(e.target.value)} aria-label="Nota para retomar" />
        <div className="row">
          <button type="button" className="btn primary" disabled={save.isPending || save.isSuccess} onClick={() => save.mutate()}>
            {save.isSuccess ? 'Guardado. ¡Hasta mañana!' : save.isPending ? 'Guardando…' : 'Terminar por hoy'}
          </button>
          {save.isSuccess && <button type="button" className="btn" onClick={onSaved}>Seguir con el próximo módulo</button>}
          {save.error && <span role="alert" className="st-error">No pude guardarla: {save.error.message}</span>}
        </div>
      </section>
    </>
  )
}

function Plan({ h }: { h: HoyT }) {
  return (
    <section className="stack" aria-labelledby="plan-h">
      <h2 id="plan-h" style={{ margin: 0 }}>Tu plan</h2>
      <span className="small muted">
        «Probabilidad de que lo tomen» es una <b>estimación</b> hecha con tus notas («dicen que toma…»), tus marcas, lo que dijiste que
        entra y lo que se repite entre fuentes. No es una garantía.
      </span>
      <ol className="modules">
        {h.modulos.map((m) => (
          <li key={m.id} aria-current={m.id === h.module_id ? 'step' : undefined}>
            <span className="num" aria-hidden="true">{m.orden}</span>
            <div className="stack" style={{ gap: 2 }}>
              <b>{m.titulo}{m.id === h.module_id && <span className="chip" style={{ marginLeft: 8 }}>hoy</span>}</b>
              <span className="small muted">{m.senales.join(' · ')}</span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <span className="chip" title="Estimación, no garantía">Probabilidad: {NIVEL[m.nivel]}</span>
              <span className="chip">{m.dominio === null ? 'Sin evaluar' : `Dominio ${Math.round(m.dominio * 100)} %`}</span>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Material continuo: las fuentes listas que el curso todavía no tiene se suman como módulos nuevos. */
function SumarMaterial({ courseId, sourceIds }: { courseId: number; sourceIds: number[] }) {
  const qc = useQueryClient()
  const { data: sources = [] } = useQuery({ queryKey: ['sources'], queryFn: api.listSources })
  const nuevas = sources.filter((s) => !sourceIds.includes(s.id) && s.status === 'ready')
  const [sel, setSel] = useState<Set<number>>(new Set())
  const add = useMutation({
    mutationFn: () => api.addSources(courseId, [...sel]),
    onSuccess: () => { setSel(new Set()); qc.invalidateQueries({ queryKey: ['course', courseId] }); qc.invalidateQueries({ queryKey: ['hoy', courseId] }) },
  })
  return (
    <section className="card stack" aria-labelledby="sumar-h">
      <h2 id="sumar-h" style={{ margin: 0 }}>Sumar material</h2>
      <span className="small muted">Apuntes nuevos, fotocopias, notas: entran como módulos nuevos sin tocar lo que ya estudiaste. <Link to="/material">Subir archivos o escribir una nota</Link></span>
      {nuevas.map((s) => (
        <label key={s.id} className="check">
          <input type="checkbox" checked={sel.has(s.id)} onChange={() => { const n = new Set(sel); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); setSel(n) }} />
          <span>{s.filename}</span>
        </label>
      ))}
      {nuevas.length > 0 && (
        <button type="button" className="btn" disabled={!sel.size || add.isPending} onClick={() => add.mutate()}>
          {add.isPending ? 'Agregando…' : 'Agregar al curso'}
        </button>
      )}
      {add.error && <span role="alert" className="st-error">No pude agregarlo: {add.error.message}</span>}
    </section>
  )
}
