import type { Source } from '../api/index.ts'

const KIND: Record<Source['kind'], string> = { pdf: 'PDF', docx: 'Word', image: 'Foto', audio: 'Audio', note: 'Nota' }

function StatusText({ s, progress }: { s: Source; progress?: number }) {
  const verb = s.kind === 'audio' ? 'Transcribiendo' : s.kind === 'image' ? 'Leyendo la foto' : 'Leyendo'
  switch (s.status) {
    case 'queued': return <span className="muted">En cola</span>
    case 'processing':
      return (
        <span className="muted row" style={{ gap: 8 }}>
          {verb}…{progress !== undefined && <> {progress} %<progress className="progress" max={100} value={progress} aria-hidden="true" /></>}
        </span>
      )
    case 'ready':
      return <span className="st-ready">Listo ✓{s.marks_count ? <span className="muted" style={{ fontWeight: 400 }}> · {s.marks_count} marcas tuyas</span> : null}</span>
    case 'error': return <span className="st-error">No pude leerlo{s.error ? `: ${s.error}` : ''}</span>
  }
}

export function FileList({ sources, progress = {}, failed = [], onDelete }: {
  sources: Source[]
  progress?: Record<number, number>
  failed?: { name: string; error: string }[]
  onDelete?: (s: Source) => void
}) {
  if (!sources.length && !failed.length) return null
  return (
    <ul className="files" aria-live="polite" aria-label="Estado de tu material">
      {sources.map((s) => (
        <li key={s.id} style={s.kind === 'note' ? { background: 'var(--warn-soft)' } : undefined}>
          <span className="kind" style={s.kind === 'audio' || s.kind === 'note' ? { color: 'var(--warn)' } : undefined}>{KIND[s.kind]}</span>
          <b style={{ flex: 1 }}>{s.filename}</b>
          <StatusText s={s} progress={progress[s.id]} />
          {onDelete && (
            <button type="button" className="btn danger" onClick={() => onDelete(s)} aria-label={`Borrar ${s.filename}`}>Borrar</button>
          )}
        </li>
      ))}
      {failed.map((f, i) => (
        <li key={`f${i}`}>
          <span className="kind" style={{ color: 'var(--err)' }}>✕</span>
          <b style={{ flex: 1 }}>{f.name}</b>
          <span className="st-error">No se subió: {f.error}</span>
        </li>
      ))}
    </ul>
  )
}
