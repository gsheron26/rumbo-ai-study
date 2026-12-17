// Mapa (markmap) y diagrama (mermaid) se renderizan dentro de un iframe aislado:
// sandbox="allow-scripts" sin allow-same-origin (origen opaco: no ve cookies, storage ni la app)
// y CSP sin red (default-src 'none'): el texto que generó el LLM se parsea ahí adentro, nunca en la app.
import { useEffect, useRef, useState } from 'react'
import { Status } from './common.tsx'

import { buildDoc, type Kind } from '../lib/sandboxDoc.ts'

// shortcut: las librerías van inline en el srcdoc (mermaid pesa ~5,7 MB); si se nota lento, servir un sandbox.html propio con CORS.
const LIBS: Record<Kind, () => Promise<string[]>> = {
  diagrama: async () => [(await import('../../node_modules/mermaid/dist/mermaid.min.js?raw')).default],
  mapa: async () => Promise.all([
    import('../../node_modules/d3/dist/d3.min.js?raw'),
    import('../../node_modules/markmap-view/dist/browser/index.js?raw'),
    import('../../node_modules/markmap-lib/dist/browser/index.iife.js?raw'),
  ]).then((m) => m.map((x) => x.default)),
}

export function Sandbox({ kind, source, title }: { kind: Kind; source: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [doc, setDoc] = useState<string | null>(null)
  const [height, setHeight] = useState(kind === 'mapa' ? 560 : 360)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    LIBS[kind]().then((libs) => alive && setDoc(buildDoc(kind, libs, source)), (e) => alive && setError(String(e)))
    return () => { alive = false }
  }, [kind, source])

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return // el origen es "null": se valida por ventana
      if (typeof e.data?.h === 'number') setHeight(Math.min(Math.max(e.data.h, 240), 1200))
      if (typeof e.data?.error === 'string') setError(e.data.error)
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [])

  if (!doc) return <Status error={error}>Preparando el dibujo…</Status>
  return (
    <>
      {error && <p className="st-error small" role="alert">No pude dibujarlo del todo: {error}</p>}
      <iframe ref={frame} className="sandbox" title={title} sandbox="allow-scripts" srcDoc={doc} style={{ height }} />
      <details className="small">
        <summary>Ver como texto</summary>
        <pre style={{ whiteSpace: 'pre-wrap' }}>{source}</pre>
      </details>
    </>
  )
}
