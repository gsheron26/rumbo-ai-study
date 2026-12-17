import type { AnchorHTMLAttributes, ReactNode } from 'react'
import { navigate } from '../lib/router.ts'
import { MOCK } from '../api/index.ts'

export function Link({ to, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      href={to}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
        e.preventDefault()
        navigate(to)
      }}
      {...rest}
    />
  )
}

const STEPS = ['Tu material', 'Cómo estudiar', 'Tu curso', 'Examen']

export function Topbar({ step, right }: { step?: number; right?: ReactNode }) {
  return (
    <header className="topbar">
      <Link to="/" className="brand">Rumbo</Link>
      {step !== undefined && (
        <ol className="steps" aria-label="Pasos">
          {STEPS.map((s, i) => (
            <li key={s} className={i < step ? 'done' : undefined} aria-current={i === step ? 'step' : undefined}>
              <span className="n" aria-hidden="true">{i < step ? '✓' : i + 1}</span>
              {s}
              {i < step && <span className="sr-only"> (hecho)</span>}
            </li>
          ))}
        </ol>
      )}
      <div className="row">
        {MOCK && <span className="mockbadge" title="Datos de ejemplo, sin backend">Modo demo</span>}
        {right}
      </div>
    </header>
  )
}

export function Status({ error, children }: { error?: unknown; children?: ReactNode }) {
  if (error) {
    return (
      <div className="status error" role="alert">
        Algo falló: {error instanceof Error ? error.message : String(error)}
      </div>
    )
  }
  return <div className="status" role="status">{children ?? 'Cargando…'}</div>
}

export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
export const baseName = (f: string) => f.replace(/\.[a-z0-9]{2,4}$/i, '')
