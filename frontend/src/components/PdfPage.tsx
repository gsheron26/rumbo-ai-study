import { useEffect, useRef, useState } from 'react'
import { Document, Page, pdfjs } from 'react-pdf'

// Se usa el pdfjs-dist que trae react-pdf, así worker y librería tienen la misma versión.
pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()

/** Muestra una página del PDF y resalta el bbox (pt PDF, origen arriba-izquierda). */
export function PdfPage({ url, page, bbox, width = 760 }: {
  url: string
  page: number
  bbox?: [number, number, number, number] | null
  width?: number
}) {
  const [scale, setScale] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (scale) box.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, [scale])

  return (
    <Document file={url} loading="Abriendo el PDF…" error="No pude abrir el PDF.">
      <div className="pdfwrap">
        <Page
          pageNumber={page}
          width={width}
          renderTextLayer={false}
          renderAnnotationLayer={false}
          loading="Cargando página…"
          onLoadSuccess={(p) => setScale(width / p.originalWidth)}
        />
        {scale && bbox && (
          <div
            ref={box}
            className="bbox"
            aria-hidden="true"
            style={{
              left: bbox[0] * scale - 4,
              top: bbox[1] * scale - 4,
              width: (bbox[2] - bbox[0]) * scale + 8,
              height: (bbox[3] - bbox[1]) * scale + 8,
            }}
          />
        )}
      </div>
    </Document>
  )
}
