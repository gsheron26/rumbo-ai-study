import { useRef, useState, type DragEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '../api/index.ts'
import { Link, Topbar } from '../components/common.tsx'
import { FileList } from '../components/FileList.tsx'
import { useSources } from '../lib/sources.ts'
import { getDraft, setDraft } from '../lib/draft.ts'
import { useRecorder } from '../lib/recorder.ts'
import { navigate } from '../lib/router.ts'

const ACCEPT = '.pdf,.docx,image/*,audio/*'
// El selector de carpetas ignora `accept`: se filtra a mano (fuera desktop.ini, .pptx, etc.).
const SUPPORTED = /\.(pdf|docx|png|jpe?g|webp|heic|gif|mp3|m4a|wav|ogg|webm|flac)$/i

export function useUpload() {
  const qc = useQueryClient()
  const [failed, setFailed] = useState<{ name: string; error: string }[]>([])
  async function upload(files: Iterable<File>) {
    const consent = getDraft().consent_external
    for (const f of files) {
      try {
        await api.uploadSource(f, consent)
      } catch (e) {
        setFailed((x) => [...x, { name: f.name, error: e instanceof Error ? e.message : String(e) }])
      }
      qc.invalidateQueries({ queryKey: ['sources'] })
    }
  }
  return { upload, failed }
}

export function Inicio() {
  const { data: sources = [], progress } = useSources()
  const { upload, failed } = useUpload()
  const [draft, setLocal] = useState(getDraft)
  const [over, setOver] = useState(false)
  const files = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const rec = useRecorder()

  const patch = (p: Partial<typeof draft>) => { setDraft(p); setLocal(getDraft()) }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    // shortcut: soltar una carpeta no recorre su contenido; para carpetas se usa el botón "Carpeta".
    upload([...e.dataTransfer.files].filter((f) => f.type || f.name.includes('.')))
  }
  async function toggleRec() {
    if (!rec.recording) return rec.start()
    const r = await rec.stop()
    upload([new File([r.blob], r.filename, { type: r.blob.type })])
  }

  return (
    <>
      <Topbar step={0} />
      <main className="page" style={{ alignItems: 'center', textAlign: 'center' }}>
        <div>
          <h1>Hola. ¿Con qué material estudiamos?</h1>
          <p className="lead">Sube lo que tengas, como lo tengas. Yo lo ordeno.</p>
        </div>

        <section
          className={`drop${over ? ' over' : ''}`}
          style={{ width: '100%', textAlign: 'left' }}
          aria-label="Subir material"
          onDragOver={(e) => { e.preventDefault(); setOver(true) }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          <span className="muted" style={{ textAlign: 'center' }}>Arrastra aquí tus archivos, o elige una opción</span>
          <div className="tiles">
            <button type="button" className="tile" onClick={() => files.current?.click()}>
              <span className="ico" aria-hidden="true">▤</span><b>Archivos</b>
              <span className="small muted">Apuntes, libros, PDF, Word, fotos, audio</span>
            </button>
            <button type="button" className="tile" onClick={() => folder.current?.click()}>
              <span className="ico" aria-hidden="true">▣</span><b>Carpeta</b>
              <span className="small muted">Toda la carpeta de la materia</span>
            </button>
            <button type="button" className="tile" onClick={toggleRec} aria-pressed={rec.recording}>
              <span className="ico" aria-hidden="true">{rec.recording ? '■' : '●'}</span>
              <b>{rec.recording ? `Detener · ${rec.seconds} s` : 'Grabar una clase'}</b>
              <span className="small muted">{rec.error ?? 'Tu voz o una clase; lo transcribo'}</span>
            </button>
            <Link to="/material#nota" className="tile warm">
              <span className="ico" aria-hidden="true" style={{ color: 'var(--warn)' }}>✎</span><b>Nota de un libro</b>
              <span className="small muted">Pensamiento · cita · fecha</span>
            </Link>
          </div>
          <input ref={files} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { upload([...(e.target.files ?? [])]); e.target.value = '' }} />
          <input
            ref={folder} type="file" hidden
            {...{ webkitdirectory: '', directory: '' }}
            onChange={(e) => { upload([...(e.target.files ?? [])].filter((f) => SUPPORTED.test(f.name))); e.target.value = '' }}
          />
          <label className="check">
            <input type="checkbox" checked={draft.consent_external} onChange={(e) => patch({ consent_external: e.target.checked })} />
            <span>
              Permito enviar el texto de lo que suba a servicios de IA externos (sin que lo guarden) para leer fotos,
              resumir y narrar. <span className="muted">Si no lo marcas, solo proceso lo que se puede hacer en tu equipo.</span>
            </span>
          </label>
          <FileList sources={sources} progress={progress} failed={failed} />
        </section>

        <form
          className="row"
          style={{ width: '100%', textAlign: 'left' }}
          onSubmit={(e) => { e.preventDefault(); navigate('/formato') }}
        >
          <label className="field" style={{ flex: '1 1 320px' }}>
            ¿Para qué es? <span className="muted" style={{ fontWeight: 400 }}>(opcional)</span>
            <input value={draft.titulo} placeholder="Parcial de Micro el jueves" onChange={(e) => patch({ titulo: e.target.value })} />
          </label>
          <label className="field">
            Fecha del examen <span className="muted" style={{ fontWeight: 400 }}>(opcional)</span>
            <input type="date" value={draft.examen_fecha} onChange={(e) => patch({ examen_fecha: e.target.value })} />
          </label>
          <button className="btn primary" style={{ alignSelf: 'flex-end' }} disabled={!sources.length}>
            Siguiente: cómo quieres estudiar →
          </button>
        </form>
        <span className="small muted">
          Puedes seguir mientras termino de leer. Todo queda privado en tu espacio. <Link to="/material">Ver y ordenar tu material</Link>
        </span>
      </main>
    </>
  )
}
