import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { api, type ItemTipo } from '../api/index.ts'
import { Link, Status, Topbar } from '../components/common.tsx'
import { ORDER, ROUTE, pickExam, saveExam, type ExamItem } from '../lib/exam.ts'
import { navigate } from '../lib/router.ts'

const TYPES: { id: ItemTipo; name: string; desc: string; example: string }[] = [
  { id: 'oral', name: 'Oral', desc: 'Te hago preguntas abiertas. Respondes hablando; lo transcribo y recibes feedback por criterio.', example: '«Explícame con tus palabras por qué una aerolínea baja precios en temporada baja».' },
  { id: 'mc', name: 'Opción múltiple', desc: 'Un reto rápido de 4 opciones. Cada opción incorrecta es creíble pero tu material la contradice.', example: '«Si E = −2, ¿qué pasa con el ingreso total al subir el precio?»' },
  { id: 'razonamiento', name: 'Razonamiento', desc: 'Un caso nuevo, con contexto, donde aplicas el concepto y justificas. Rúbrica de 3 niveles.', example: '«Una cafetería sube 20 % el precio y vende 30 % menos. ¿Hizo bien?»' },
]
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function Examen({ courseId }: { courseId: number }) {
  const course = useQuery({ queryKey: ['course', courseId], queryFn: () => api.getCourse(courseId) })
  const [tipos, setTipos] = useState<ItemTipo[]>(['mc', 'oral', 'razonamiento'])
  const [cantidad, setCantidad] = useState(10)
  const [timer, setTimer] = useState<number | null>(null)
  const [progress, setProgress] = useState('')
  // El tipo de examen se eligió al configurar la materia; acá solo se puede cambiar para esta vez.
  const elegido = course.data?.tipo_examen
  useEffect(() => { if (elegido?.length) setTipos(elegido) }, [elegido])

  const gen = useMutation({
    mutationFn: async () => {
      const modules = course.data!.modules
      const byModule: ExamItem[][] = []
      // Encola todos de una vez; los que quedaron en error se reintentan (lo pidió el usuario con el botón).
      for (const m of modules) await api.getArtifact(m.id, 'examen', undefined, true)
      for (const [i, m] of modules.entries()) {
        setProgress(`Preparando preguntas del módulo ${i + 1} de ${modules.length}…`)
        // El examen es un artefacto perezoso: se espera a que esté listo (máx. ~3 min por módulo).
        let ok = false
        for (let t = 0; t <= 120; t++) {
          const a = await api.getArtifact(m.id, 'examen')
          if (a.estado === 'ready') { ok = true; break }
          if (a.estado === 'error') break // un módulo que falla no tumba el examen entero
          await sleep(1500)
        }
        const items: ExamItem[] = []
        if (ok) for (const tipo of tipos) items.push(...(await api.getItems(m.id, tipo)).map((it) => ({ ...it, moduleId: m.id })))
        byModule.push(items)
      }
      // Como la sesión del §9: N de opción múltiple, 2 orales y 1 de razonamiento, repartidas entre módulos.
      const items = pickExam(byModule, { mc: cantidad, oral: 2, razonamiento: 1 })
      if (!items.length) throw new Error('no pude crear preguntas con tu material; prueba de nuevo en un rato')
      const ordered = ORDER.filter((t) => tipos.includes(t))
      saveExam({ courseId, tipos: ordered, timer, items, results: {}, due: {} })
      api.createSession(courseId, { tipo: 'simulacro' }).catch(() => { /* el plan lo vuelve a proponer */ })
      const first = ordered.find((t) => items.some((i) => i.tipo === t))!
      navigate(`/curso/${courseId}/${ROUTE[first]}`)
    },
  })

  const toggle = (t: ItemTipo) => setTipos(tipos.includes(t) ? tipos.filter((x) => x !== t) : [...tipos, t])

  return (
    <>
      <Topbar step={3} />
      <main className="page">
        <div>
          <Link to={`/curso/${courseId}`}>← Volver al curso</Link>
          <h1 style={{ marginTop: 10 }}>¿Cómo es tu examen real?</h1>
          <p className="lead">No es lo mismo un oral que un multiple choice. Elige uno o combina, como tu parcial. Así genero el tipo de pregunta correcto.</p>
        </div>
        <div className="tiles" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          {TYPES.map((t) => (
            <button key={t.id} type="button" className="fmt" aria-pressed={tipos.includes(t.id)} onClick={() => toggle(t.id)}>
              <span className="row spread" style={{ width: '100%' }}>
                <b style={{ fontSize: 18 }}>{t.name}</b>
                <span className="glyph" aria-hidden="true" style={{ width: 28, height: 28, fontSize: 14 }}>{tipos.includes(t.id) ? '✓' : ''}</span>
              </span>
              <span className="small">{t.desc}</span>
              <span className="tag"><i>{t.example}</i></span>
            </button>
          ))}
        </div>
        <div className="card row spread">
          <label className="field">Preguntas de opción múltiple
            <select value={cantidad} onChange={(e) => setCantidad(+e.target.value)}>
              {[5, 10, 20].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <div className="row" role="group" aria-label="Temporizador">
            <b className="small">Temporizador</b>
            <button type="button" className="btn" aria-pressed={timer === 20} onClick={() => setTimer(20)}>20 s</button>
            <button type="button" className="btn" aria-pressed={timer === null} onClick={() => setTimer(null)}>Sin tiempo</button>
          </div>
          <button type="button" className="btn primary" disabled={!tipos.length || !course.data || gen.isPending} onClick={() => gen.mutate()}>
            {gen.isPending ? 'Generando…' : 'Generar examen'}
          </button>
        </div>
        {gen.isPending && <Status>{progress}</Status>}
        {gen.error && <Status error={gen.error} />}
        {course.error && <Status error={course.error} />}
      </main>
    </>
  )
}
