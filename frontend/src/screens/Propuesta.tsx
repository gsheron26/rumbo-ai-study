import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { api, type Formato, type ModuleEdit } from '../api/index.ts'
import { Status, Topbar } from '../components/common.tsx'
import { getDraft } from '../lib/draft.ts'
import { navigate } from '../lib/router.ts'

const NAMES: Record<Formato, string> = { resumen: 'Resumen', narracion: 'Narración', mapa: 'Mapa mental', diagrama: 'Diagrama', examen: 'Examen', ejemplos: 'Ejemplos' }

export function Propuesta({ courseId }: { courseId: number }) {
  const [attempt, setAttempt] = useState(0)
  const q = useQuery({
    queryKey: ['proposal', courseId, attempt],
    queryFn: () => api.proposal(courseId),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })
  const [mods, setMods] = useState<ModuleEdit[]>([])
  useEffect(() => { if (q.data) setMods(q.data.modules) }, [q.data])
  const formatos = getDraft().formatos

  const save = useMutation({
    mutationFn: async () => {
      await api.saveModules(courseId, mods.map((m, i) => ({ ...m, orden: i + 1, titulo: m.titulo.trim() || `Módulo ${i + 1}` })))
      // Lo que promete esta pantalla: el primer formato de cada módulo se encola al crear el curso, no al abrirlo.
      const first = formatos.find((f) => f !== 'examen')
      if (first) {
        const { modules } = await api.getCourse(courseId)
        await Promise.all(modules.map((m) => api.getArtifact(m.id, first).catch(() => undefined)))
      }
    },
    onSuccess: () => navigate(`/curso/${courseId}/hoy`),
  })

  const update = (i: number, titulo: string) => setMods(mods.map((m, j) => (j === i ? { ...m, titulo } : m)))
  const move = (i: number, d: -1 | 1) => {
    const next = [...mods]
    ;[next[i], next[i + d]] = [next[i + d], next[i]]
    setMods(next)
  }

  return (
    <>
      <Topbar step={2} />
      <main className="page">
        <div>
          <h1>Propuesta de curso</h1>
          <p className="lead">
            Te propongo <b>{mods.length} módulos</b> hechos con tu material. Quita, mueve o renombra lo que quieras antes de crear el curso.
            {formatos[0] && <> El <b>{NAMES[formatos[0]].toLowerCase()}</b> de cada módulo queda listo al crear el curso; el resto se crea cuando lo abras.</>}
          </p>
        </div>

        {q.isPending ? <Status>Leyendo tu material para proponer módulos…</Status>
          : q.error ? <Status error={q.error} />
            : (
              <ol className="modules">
                {mods.map((m, i) => (
                  <li key={m.id ?? `n${i}`}>
                    <span className="num" aria-hidden="true">{i + 1}</span>
                    <input aria-label={`Título del módulo ${i + 1}`} value={m.titulo} onChange={(e) => update(i, e.target.value)} />
                    <div className="row" style={{ gap: 6 }}>
                      {formatos.map((f) => <span key={f} className="chip">{NAMES[f]}</span>)}
                      <span className="chip">{m.fragment_ids.length} fragmentos de tu material</span>
                    </div>
                    <div className="row" style={{ gap: 4 }}>
                      <button type="button" className="iconbtn" aria-label={`Subir módulo ${i + 1}`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                      <button type="button" className="iconbtn" aria-label={`Bajar módulo ${i + 1}`} disabled={i === mods.length - 1} onClick={() => move(i, 1)}>↓</button>
                      <button type="button" className="btn" onClick={() => setMods(mods.filter((_, j) => j !== i))}>Quitar</button>
                    </div>
                  </li>
                ))}
              </ol>
            )}

        {save.error && <p role="alert" className="st-error">No pude guardar los módulos: {save.error.message}</p>}
        <div className="row">
          <button type="button" className="btn" disabled={q.isFetching} onClick={() => setAttempt((a) => a + 1)}>Otra propuesta</button>
          <button type="button" className="btn" onClick={() => setMods([...mods, { orden: mods.length + 1, titulo: '', fragment_ids: [] }])}>+ Añadir módulo</button>
          <button type="button" className="btn primary" disabled={!mods.length || save.isPending || q.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Creando…' : 'Aceptar y crear curso'}
          </button>
        </div>
      </main>
    </>
  )
}
