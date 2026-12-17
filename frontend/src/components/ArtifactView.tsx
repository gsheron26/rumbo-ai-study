import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Sandbox } from './Sandbox.tsx'
import { api, type Artifact, type ArtifactTipo } from '../api/index.ts'
import { Status } from './common.tsx'
import { Lesson } from './Lesson.tsx'

export function useArtifact<T extends ArtifactTipo>(moduleId: number, tipo: T, sourceIds: number[] | undefined, enabled = true) {
  return useQuery({
    queryKey: ['artifact', moduleId, tipo, sourceIds?.join(',') ?? 'all'],
    queryFn: () => api.getArtifact(moduleId, tipo, sourceIds),
    enabled,
    // Generación perezosa: mientras el backend trabaja, consultamos cada 1,5 s.
    refetchInterval: (q) => (q.state.data && ['pending', 'running'].includes(q.state.data.estado) ? 1500 : false),
  })
}

const WORKING: Record<ArtifactTipo, string> = {
  resumen: 'Escribiendo el resumen', narracion: 'Grabando la narración', mapa: 'Armando el mapa mental',
  diagrama: 'Dibujando el diagrama', examen: 'Preparando preguntas', ejemplos: 'Buscando ejemplos concretos',
}

export function ArtifactView({ moduleId, tipo, sourceIds }: { moduleId: number; tipo: ArtifactTipo; sourceIds?: number[] }) {
  const q = useArtifact(moduleId, tipo, sourceIds)
  if (q.error) return <Status error={q.error} />
  const a = q.data
  if (!a || a.estado === 'pending' || a.estado === 'running') {
    return <Status>{WORKING[tipo]}{a?.estado === 'running' ? '… ya casi' : '… (menos de 1 min)'}</Status>
  }
  if (a.estado === 'error' || !a.payload) {
    return (
      <div className="status error" role="alert">
        No pude crear este formato{a?.error ? ` (${a.error})` : ''}. <button type="button" className="link" onClick={() => api.getArtifact(moduleId, tipo, sourceIds, true).finally(() => q.refetch())}>Reintentar</button>
      </div>
    )
  }
  return <Ready tipo={tipo} a={a} />
}

function Ready({ tipo, a }: { tipo: ArtifactTipo; a: Artifact }) {
  if (tipo === 'resumen' || tipo === 'ejemplos') return <Lesson markdown={(a as Artifact<'resumen'>).payload!.markdown} citas={a.citas} />
  if (tipo === 'narracion') return <Narration url={(a as Artifact<'narracion'>).payload!.audio_url} />
  if (tipo === 'mapa') return <Sandbox kind="mapa" source={(a as Artifact<'mapa'>).payload!.markdown} title="Mapa mental del módulo" />
  if (tipo === 'diagrama') return <Sandbox kind="diagrama" source={(a as Artifact<'diagrama'>).payload!.mermaid} title="Diagrama del módulo" />
  return <Status>Este formato no se muestra acá.</Status>
}

function Narration({ url }: { url: string }) {
  const ref = useRef<HTMLAudioElement>(null)
  const [rate, setRate] = useState(1)
  return (
    <div className="card stack">
      <audio ref={ref} src={url} controls preload="metadata" style={{ width: '100%' }} aria-label="Narración del módulo" />
      <div className="row" role="group" aria-label="Velocidad">
        <span className="small muted">Velocidad</span>
        {[1, 1.25, 1.5].map((r) => (
          <button key={r} type="button" className="btn" aria-pressed={rate === r}
            onClick={() => { setRate(r); if (ref.current) ref.current.playbackRate = r }}>{r}×</button>
        ))}
      </div>
    </div>
  )
}
