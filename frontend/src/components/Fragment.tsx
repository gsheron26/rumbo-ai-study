import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type Cita, type Fragment, type Source } from '../api/index.ts'
import { baseName, fmtTime } from './common.tsx'

const PdfPage = lazy(() => import('./PdfPage.tsx').then((m) => ({ default: m.PdfPage })))

const READ_BY_AI = new Set(['vlm', 'asr', 'color_mask'])
export const readByAi = (f: Fragment) => READ_BY_AI.has(f.origin) && !f.confirmed_by_user

export const useFragment = (id: number) =>
  useQuery({ queryKey: ['fragment', id], queryFn: () => api.getFragment(id), staleTime: 60_000 })

export function useSourceMap() {
  const { data = [] } = useQuery({ queryKey: ['sources'], queryFn: api.listSources })
  return new Map(data.map((s) => [s.id, s]))
}

export function fragmentLabel(f: Fragment, src?: Source) {
  const name = src ? baseName(src.filename) : 'Fuente'
  if (f.page) return `${name} · p. ${f.page}`
  if (f.t_start !== null) return `${name} · ${fmtTime(f.t_start)}`
  return name
}

/** Chip de cita: abre el original en la página y el bbox (PDF), el minuto (audio) o el texto. */
export function CitaChip({ fragmentId, verificada = 'si' }: { fragmentId: number; verificada?: Cita['verificada'] }) {
  const { data: f } = useFragment(fragmentId)
  const sources = useSourceMap()
  const [open, setOpen] = useState(false)
  const label = f ? fragmentLabel(f, sources.get(f.source_id)) : 'Cita'
  const warn = verificada !== 'si'
  return (
    <>
      <button
        type="button"
        className={`cita${warn ? ' warn' : ''}`}
        onClick={() => setOpen(true)}
        aria-label={`Ver la fuente: ${label}${warn ? `. Cita ${verificada === 'no' ? 'no verificada' : 'verificada a medias'}` : ''}`}
      >
        {warn && '⚠ '}{label}
      </button>
      {/* portal: the chip lives inside a <p>, and a <dialog> with blocks there is invalid HTML */}
      {open && f && createPortal(<FragmentDialog fragment={f} source={sources.get(f.source_id)} verificada={verificada} onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

/** Spanish voice installed on the device. Remote voices (e.g. Chrome's "Google español") send the text to Google, and the front doesn't know the source's consent_external. */
function useLocalVoice() {
  const [voice, setVoice] = useState<SpeechSynthesisVoice>()
  useEffect(() => {
    if (!('speechSynthesis' in window)) return
    const pick = () => setVoice(speechSynthesis.getVoices().find((v) => v.localService && v.lang.startsWith('es')))
    pick()
    speechSynthesis.addEventListener('voiceschanged', pick) // Chrome loads voices async
    return () => { speechSynthesis.removeEventListener('voiceschanged', pick); speechSynthesis.cancel() }
  }, [])
  return voice
}

export function FragmentDialog({ fragment: f, source, verificada, onClose }: {
  fragment: Fragment
  source?: Source
  verificada?: Cita['verificada']
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const voice = useLocalVoice()
  useEffect(() => { ref.current?.showModal() }, [])
  const url = source ? api.sourceFileUrl(source.id) : ''
  const listen = () => {
    if (!voice) return
    speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(f.text)
    u.voice = voice
    u.lang = voice.lang
    speechSynthesis.speak(u)
  }

  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby={`dlg-${f.id}`}>
      <div className="dlg-head">
        <b id={`dlg-${f.id}`}>{fragmentLabel(f, source)}</b>
        <button type="button" className="btn" onClick={() => ref.current?.close()} autoFocus>Cerrar</button>
      </div>
      <div className="dlg-body stack">
        {verificada && verificada !== 'si' && (
          <p className="notice" style={{ margin: 0 }}>
            {verificada === 'no'
              ? 'Ojo: el verificador no encontró en este fragmento lo que afirma la frase.'
              : 'Ojo: este fragmento respalda la frase solo en parte.'}
          </p>
        )}
        <FragmentCard fragment={f} />
        {/* audio sources already play the real recording below */}
        {voice && source && source.kind !== 'audio' && (
          <button type="button" className="btn soft" style={{ alignSelf: 'start' }} onClick={listen}>Escuchar el original</button>
        )}
        {source?.kind === 'pdf' && f.page ? (
          <Suspense fallback={<p>Abriendo el PDF…</p>}>
            <PdfPage url={url} page={f.page} bbox={f.bbox} />
          </Suspense>
        ) : source?.kind === 'audio' && f.t_start !== null ? (
          <audio
            ref={audio}
            src={url}
            controls
            onLoadedMetadata={() => { if (audio.current) audio.current.currentTime = f.t_start ?? 0 }}
            aria-label={`Audio desde ${fmtTime(f.t_start)}`}
            style={{ width: '100%' }}
          />
        ) : null}
      </div>
    </dialog>
  )
}

const KIND_LABEL: Partial<Record<Fragment['kind'], string>> = {
  highlight: 'Resaltaste', underline: 'Subrayaste', strike: 'Tachaste', ink: 'Marcaste a mano',
  handwriting: 'Escribiste a mano', comment: 'Comentaste', note: 'Tu nota', transcript: 'Dicho en clase',
}

/** Texto del fragmento + aviso cuando lo leyó la IA, con opción de confirmar o corregir. */
export function FragmentCard({ fragment: f, label }: { fragment: Fragment; label?: string }) {
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(f.text)
  const patch = useMutation({
    mutationFn: (p: { text?: string; confirmed_by_user: boolean }) => api.patchFragment(f.id, p),
    onSuccess: () => {
      // v0 no define qué devuelve el PATCH: se vuelve a leer en vez de confiar en la respuesta.
      qc.invalidateQueries({ queryKey: ['fragment', f.id] })
      qc.invalidateQueries({ queryKey: ['marks'] })
      setEditing(false)
    },
  })
  const ai = readByAi(f)

  return (
    <div className={`mark${ai ? ' ai' : ''}`} style={f.color ? { borderLeftColor: f.color } : undefined}>
      <span className="meta">{KIND_LABEL[f.kind] ?? 'Fragmento'}{label ? ` · ${label}` : ''}</span>
      {editing ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); patch.mutate({ text, confirmed_by_user: true }) }}>
          <label className="field">Texto corregido
            <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          </label>
          <div className="row">
            <button className="btn primary" disabled={patch.isPending}>Guardar</button>
            <button type="button" className="btn" onClick={() => { setEditing(false); setText(f.text) }}>Cancelar</button>
          </div>
        </form>
      ) : (
        <span>«{f.text}»</span>
      )}
      {ai && !editing && (
        <div className="notice row" style={{ gap: 8 }}>
          <span style={{ flex: '1 1 220px' }}>
            Esto lo leyó la IA{f.origin === 'asr' ? ' desde el audio' : ' desde una imagen'}
            {f.confidence !== null && ` (confianza ${Math.round(f.confidence * 100)} %)`}. ¿Está bien?
          </span>
          <button type="button" className="btn" disabled={patch.isPending} onClick={() => patch.mutate({ confirmed_by_user: true })}>Sí, está bien</button>
          <button type="button" className="btn" onClick={() => setEditing(true)}>Corregir</button>
        </div>
      )}
      {patch.error && <span role="alert" className="st-error small">No pude guardar: {patch.error.message}</span>}
    </div>
  )
}
