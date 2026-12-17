import type { ReactNode } from 'react'
import type { Cita } from '../api/index.ts'
import { parseMarkdown, type Inline } from '../lib/markdown.ts'
import { CitaChip } from './Fragment.tsx'

function renderRun(run: Inline[], key: string): ReactNode[] {
  return run.map((x, i) => {
    const k = `${key}-${i}`
    if (x.t === 'strong') return <strong key={k}>{x.v}</strong>
    if (x.t === 'em') return <em key={k}>{x.v}</em>
    if (x.t === 'code') return <code key={k}>{x.v}</code>
    return x.t === 'text' ? <span key={k}>{x.v}</span> : null
  })
}

/** Texto con chips: la frase previa a un grupo de citas se marca si alguna no está verificada. */
function Inlines({ c, citas, k }: { c: Inline[]; citas: Cita[]; k: string }) {
  const out: ReactNode[] = []
  let run: Inline[] = []
  for (let i = 0; i < c.length; i++) {
    const x = c[i]
    if (x.t !== 'cita') { run.push(x); continue }
    const group: number[] = []
    while (i < c.length && c[i].t === 'cita') group.push((c[i++] as { n: number }).n)
    i--
    const bad = group.some((n) => citas[n - 1] && citas[n - 1].verificada !== 'si')
    out.push(bad
      ? <mark key={`${k}m${i}`} className="unverified" title="Esta frase no quedó del todo respaldada por su cita">{renderRun(run, `${k}r${i}`)}</mark>
      : renderRun(run, `${k}r${i}`))
    run = []
    for (const n of group) {
      const cita = citas[n - 1]
      out.push(' ', cita
        ? <CitaChip key={`${k}c${i}-${n}`} fragmentId={cita.fragment_id} verificada={cita.verificada} />
        : <sup key={`${k}c${i}-${n}`}>[{n}]</sup>)
    }
  }
  out.push(renderRun(run, `${k}end`))
  return <>{out}</>
}

export function Lesson({ markdown, citas = [] }: { markdown: string; citas?: Cita[] }) {
  const blocks = parseMarkdown(markdown)
  // Si el backend no marca dónde va cada cita ([^N], propuesta v0.1), las mostramos todas al final.
  const inline = blocks.some((b) => ('items' in b ? b.items.flat() : b.c).some((x) => x.t === 'cita'))
  return (
    <article className="lesson">
      {blocks.map((b, i) => {
        const k = String(i)
        if (b.t === 'h') {
          const H = b.level <= 2 ? 'h2' : 'h3'
          return <H key={k}><Inlines c={b.c} citas={citas} k={k} /></H>
        }
        if (b.t === 'p') return <p key={k}><Inlines c={b.c} citas={citas} k={k} /></p>
        const L = b.t
        return <L key={k}>{b.items.map((it, j) => <li key={j}><Inlines c={it} citas={citas} k={`${k}.${j}`} /></li>)}</L>
      })}
      {!inline && citas.length > 0 && (
        <p className="small">
          <span className="muted">Fuentes de este resumen: </span>
          {citas.map((c, i) => <CitaChip key={i} fragmentId={c.fragment_id} verificada={c.verificada} />)}
        </p>
      )}
    </article>
  )
}
