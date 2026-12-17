import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { api, type Formato as F, type ItemTipo, type Preferencia } from '../api/index.ts'
import { Link, Topbar } from '../components/common.tsx'
import { getDraft, setDraft } from '../lib/draft.ts'
import { useSources } from '../lib/sources.ts'
import { navigate } from '../lib/router.ts'
import { conPreferencia } from '../lib/plan.ts'

// El video queda fuera del MVP (docs/decisiones.md).
const FORMATS: { id: F; glyph: string; name: string; desc: string; tag: string }[] = [
  { id: 'resumen', glyph: 'Aa', name: 'Resumen', desc: 'Lo esencial de tus apuntes, con la cita de cada idea.', tag: '~5 min de lectura por módulo' },
  { id: 'ejemplos', glyph: '◎', name: 'Ejemplos', desc: 'Casos concretos y aplicables de cada concepto, con la cita de dónde sale.', tag: '~3 min por módulo' },
  { id: 'narracion', glyph: '♪', name: 'Narración', desc: 'Alguien te lee el resumen de tus apuntes.', tag: '~8 min de audio por módulo' },
  { id: 'diagrama', glyph: '⇄', name: 'Diagrama', desc: 'Procesos y causas en flechas: qué lleva a qué.', tag: 'Listo en segundos' },
  { id: 'mapa', glyph: '✳', name: 'Mapa mental', desc: 'Conceptos y tus notas conectadas en un solo mapa.', tag: 'Listo en segundos' },
]
const MINUTES = [[10, '10 min (me cuesta arrancar)'], [20, '20 min'], [45, '45 min'], [90, '1 h 30']] as const
const EXAM: [ItemTipo, string][] = [['mc', 'Opción múltiple'], ['oral', 'Oral'], ['razonamiento', 'Razonamiento / casos']]
const PREF: [Preferencia, string][] = [['leer', 'Leer'], ['escuchar', 'Escuchar'], ['ver', 'Ver (mapas)']]

export function Formato() {
  const [draft, setLocal] = useState(getDraft)
  const { data: sources = [] } = useSources()
  const patch = (p: Partial<typeof draft>) => { setDraft(p); setLocal(getDraft()) }
  const order = draft.formatos
  const toggle = (id: F) => patch({ formatos: order.includes(id) ? order.filter((x) => x !== id) : [...order, id] })
  const usable = sources.filter((s) => s.status !== 'error')
  // Una fuente que todavía se está leyendo no tiene fragmentos: el curso saldría sin módulos.
  const reading = usable.some((s) => s.status !== 'ready')
  const days = draft.examen_fecha ? Math.ceil((Date.parse(draft.examen_fecha) - Date.now()) / 86_400_000) : null

  // Quien no marcó el permiso al subir puede darlo acá: sin él no hay módulos, resúmenes ni preguntas.
  const [askedConsent] = useState(!draft.consent_external)
  const create = useMutation({
    mutationFn: async () => {
      const c = await api.createCourse({
        titulo: draft.titulo.trim() || 'Mi curso',
        examen_fecha: draft.examen_fecha || undefined,
        source_ids: usable.map((s) => s.id),
        formatos: order,
        minutos_dia: draft.minutos_dia,
        tipo_examen: draft.tipo_examen.length ? draft.tipo_examen : undefined,
        preferencia: draft.preferencia || undefined,
        que_entra: draft.que_entra.trim() || undefined,
      })
      if (askedConsent && draft.consent_external) await api.grantConsent(c.id)
      return c
    },
    onSuccess: ({ id }) => navigate(`/curso/${id}/propuesta`),
  })

  return (
    <>
      <Topbar step={1} />
      <main className="page">
        <div>
          <Link to="/nuevo">← Añadir más material</Link>
          <h1 style={{ marginTop: 10 }}>
            {usable.length ? `Tengo ${usable.length} ${usable.length === 1 ? 'fuente' : 'fuentes'}. ¿Cómo quieres estudiarlas?` : '¿Cómo quieres estudiar?'}
          </h1>
          <p className="lead">
            Marca uno o varios. Cada módulo de tu curso tendrá todos los que marques, hechos de tu mismo material: son formas
            distintas de ver lo mismo y cambias entre ellas con pestañas. <b>El primero que marques queda listo al crear el curso;
            los demás se crean cuando abres su pestaña</b> (tardan menos de un minuto).
          </p>
        </div>
        <div className="tiles" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
          {FORMATS.map((f) => {
            const idx = order.indexOf(f.id)
            return (
              <button key={f.id} type="button" className="fmt" aria-pressed={idx >= 0} onClick={() => toggle(f.id)}>
                <span className="row spread" style={{ width: '100%' }}>
                  <span className="glyph" aria-hidden="true">{f.glyph}</span>
                  {idx >= 0 && <span className="chip" aria-label={`orden ${idx + 1}`}>{idx + 1}º</span>}
                </span>
                <b style={{ fontSize: 17 }}>{f.name}</b>
                <span className="small muted">{f.desc}</span>
                <span className={`tag${idx === 0 ? ' first' : idx > 0 ? ' later' : ''}`}>
                  {idx === 0 ? '1º · listo al crear el curso' : idx > 0 ? `${idx + 1}º · se crea al abrir su pestaña` : f.tag}
                </span>
              </button>
            )
          })}
        </div>
        <section className="card stack" aria-labelledby="examen-h">
          <h2 id="examen-h" style={{ margin: 0 }}>Tu examen <span className="small muted" style={{ fontWeight: 400 }}>· una vez, en un minuto</span></h2>
          <div className="row">
            <label className="field">Fecha del examen
              <input type="date" value={draft.examen_fecha} onChange={(e) => patch({ examen_fecha: e.target.value })} />
            </label>
            <div className="row" role="group" aria-label="Tipo de examen">
              <b className="small">¿Cómo te toman?</b>
              {EXAM.map(([t, label]) => (
                <button key={t} type="button" className="btn" aria-pressed={draft.tipo_examen.includes(t)}
                  onClick={() => patch({ tipo_examen: draft.tipo_examen.includes(t) ? draft.tipo_examen.filter((x) => x !== t) : [...draft.tipo_examen, t] })}>{label}</button>
              ))}
            </div>
          </div>
          <label className="field">¿Qué entra? <span className="muted" style={{ fontWeight: 400 }}>(opcional: si no lo sabés, lo estimo de tu material y tus notas)</span>
            <input value={draft.que_entra} placeholder="Unidades 1 a 3, ciclo de Krebs, glucólisis…" onChange={(e) => patch({ que_entra: e.target.value })} />
          </label>
          <div className="row" role="group" aria-label="Cómo te gusta estudiar">
            <b className="small">¿Cómo preferís estudiar?</b>
            {PREF.map(([p, label]) => (
              <button key={p} type="button" className="btn" aria-pressed={draft.preferencia === p}
                onClick={() => patch({ preferencia: p, formatos: conPreferencia(order, p) })}>{label}</button>
            ))}
          </div>
        </section>
        <div className="card row spread">
          <div className="row" role="group" aria-label="Tiempo por día">
            <b>¿Cuánto tiempo tienes al día?</b>
            {MINUTES.map(([m, label]) => (
              <button key={m} type="button" className="btn" aria-pressed={draft.minutos_dia === m} onClick={() => patch({ minutos_dia: m })}>{label}</button>
            ))}
          </div>
          {days !== null && days >= 0 && <span className="muted">Faltan {days} {days === 1 ? 'día' : 'días'} para tu examen.</span>}
        </div>
        {askedConsent && (
          <label className="check card" style={{ borderColor: 'var(--warn-line)', background: 'var(--warn-soft)' }}>
            <input type="checkbox" checked={draft.consent_external} onChange={(e) => patch({ consent_external: e.target.checked })} />
            <span>
              <b>Permito usar la IA con este material.</b> Sin este permiso no puedo armar módulos, resúmenes, mapas, audios ni preguntas.
              <span className="muted"> El texto se envía a servicios de IA externos, sin que lo guarden.</span>
            </span>
          </label>
        )}
        {create.error && <p role="alert" className="st-error">No pude crear el curso: {create.error.message}</p>}
        <div className="row">
          <button
            type="button" className="btn primary"
            disabled={!order.length || !usable.length || reading || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? 'Creando…' : 'Ver propuesta de curso'}
          </button>
          {!order.length && <span className="small muted">Marca al menos un formato.</span>}
          {reading && <span className="small muted" role="status">Espero a terminar de leer tu material (un PDF grande puede tardar unos minutos).</span>}
        </div>
      </main>
    </>
  )
}
