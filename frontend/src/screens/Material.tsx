import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, type Source } from '../api/index.ts'
import { Link, Topbar } from '../components/common.tsx'
import { FileList } from '../components/FileList.tsx'
import { useSources } from '../lib/sources.ts'
import { useUpload } from './Inicio.tsx'
import { getDraft } from '../lib/draft.ts'

const today = () => new Date().toLocaleDateString('es-AR')

export function Material() {
  const qc = useQueryClient()
  const { data: sources = [], progress, error } = useSources()
  const { upload, failed } = useUpload()
  const files = useRef<HTMLInputElement>(null)
  const notaRef = useRef<HTMLTextAreaElement>(null)
  const [note, setNote] = useState({ pensamiento: '', cita: '', fuente: '', fecha: today() })
  const [msg, setMsg] = useState('')

  useEffect(() => { if (location.hash === '#nota') notaRef.current?.focus() }, [])

  const del = useMutation({
    mutationFn: (s: Source) => api.deleteSource(s.id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sources'] }),
  })
  const save = useMutation({
    mutationFn: () => api.createNote({ ...note, cita: note.cita || undefined, fuente: note.fuente || undefined, consent_external: getDraft().consent_external }),
    onSuccess: () => {
      setNote({ pensamiento: '', cita: '', fuente: '', fecha: today() })
      setMsg('Nota guardada.')
      qc.invalidateQueries({ queryKey: ['sources'] })
    },
  })

  const onDelete = (s: Source) => {
    if (confirm(`¿Borrar «${s.filename}»? Se borran también sus fragmentos, resúmenes y caché. No se puede deshacer.`)) del.mutate(s)
  }
  const submit = (e: FormEvent) => { e.preventDefault(); setMsg(''); save.mutate() }
  const notes = sources.filter((s) => s.kind === 'note')

  return (
    <>
      <Topbar step={0} />
      <main className="page grid2" style={{ maxWidth: 1180 }}>
        <section className="stack" style={{ gap: 20 }}>
          <div>
            <h1>Tu material</h1>
            <p className="lead">Todo lo que subas queda solo en tu espacio. Cada resumen y pregunta citará de qué archivo y página sale.</p>
          </div>
          <div className="drop">
            <b>Sube apuntes, libros o audio de clase</b>
            <span className="small muted">PDF, Word, fotos de apuntes o audio</span>
            <div className="row">
              <button type="button" className="btn soft" onClick={() => files.current?.click()}>Subir archivos</button>
              <Link to="/nuevo" className="btn">Más opciones (carpeta, grabar)</Link>
            </div>
            <input ref={files} type="file" multiple accept=".pdf,.docx,image/*,audio/*" hidden onChange={(e) => { upload([...(e.target.files ?? [])]); e.target.value = '' }} />
          </div>
          {error ? <p role="alert" className="st-error">No pude cargar tu material.</p> : null}
          {del.error && <p role="alert" className="st-error">No pude borrar: {del.error.message}</p>}
          <FileList sources={sources} progress={progress} failed={failed} onDelete={onDelete} />
          <div className="row">
            <Link to="/formato" className="btn primary">Continuar</Link>
          </div>
        </section>

        <aside className="card stack" aria-labelledby="nota-h" style={{ background: 'var(--warn-soft)', borderColor: 'var(--warn-line)', alignSelf: 'start' }}>
          <h2 id="nota-h">Nota rápida · pensamiento · cita · fecha</h2>
          <p className="small muted" style={{ margin: 0 }}>Como en tu libreta: no hace falta haber leído el libro entero.</p>
          <form className="stack" onSubmit={submit}>
            <label className="field">Pensamiento
              <textarea ref={notaRef} id="nota" rows={2} required value={note.pensamiento} onChange={(e) => setNote({ ...note, pensamiento: e.target.value })} />
            </label>
            <label className="field">Cita textual <span className="muted" style={{ fontWeight: 400 }}>(opcional)</span>
              <textarea rows={2} value={note.cita} placeholder="Pega aquí la frase del libro" onChange={(e) => setNote({ ...note, cita: e.target.value })} />
            </label>
            <div className="row">
              <label className="field" style={{ flex: 2 }}>Fuente y página
                <input value={note.fuente} placeholder="Libro de micro, p. 112" onChange={(e) => setNote({ ...note, fuente: e.target.value })} />
              </label>
              <label className="field" style={{ flex: 1 }}>Fecha
                <input required value={note.fecha} onChange={(e) => setNote({ ...note, fecha: e.target.value })} />
              </label>
            </div>
            <button className="btn primary" disabled={save.isPending}>{save.isPending ? 'Guardando…' : 'Guardar nota'}</button>
            <span role="status" className="small">{save.error ? `No pude guardarla: ${save.error.message}` : msg}</span>
          </form>
          {notes.length > 0 && (
            <div className="stack small">
              <b>Tus notas ({notes.length})</b>
              {notes.map((n) => <span key={n.id} className="muted">{n.filename}</span>)}
            </div>
          )}
        </aside>
      </main>
    </>
  )
}
