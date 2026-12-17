// Lo que el alumno va eligiendo entre pantallas antes de crear el curso (sobrevive a un F5).
import type { Formato, ItemTipo, Preferencia } from '../api/types.ts'

export interface Draft {
  titulo: string
  examen_fecha: string
  formatos: Formato[]
  minutos_dia: number
  consent_external: boolean
  tipo_examen: ItemTipo[]
  preferencia: Preferencia | ''
  que_entra: string
}

const KEY = 'rumbo.draft'
const DEFAULT: Draft = { titulo: '', examen_fecha: '', formatos: ['resumen'], minutos_dia: 45, consent_external: false, tipo_examen: [], preferencia: '', que_entra: '' }

export function getDraft(): Draft {
  try {
    return { ...DEFAULT, ...JSON.parse(sessionStorage.getItem(KEY) ?? '{}') }
  } catch {
    return DEFAULT
  }
}

export function setDraft(patch: Partial<Draft>) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...getDraft(), ...patch }))
  } catch { /* almacenamiento bloqueado: se pierde al recargar */ }
}
