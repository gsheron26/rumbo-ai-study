// Preferencia → formato del bloque diario. Debe coincidir con backend/estudio/plan.py (hoy → formato).
import type { Formato, Preferencia } from '../api/types.ts'

export const FORMATO_DE: Record<Preferencia, Formato> = { leer: 'resumen', escuchar: 'narracion', ver: 'mapa' }

/** El formato preferido pasa a ser el primero (el que se crea al aceptar el curso); el resto se conserva. */
export function conPreferencia(formatos: Formato[], p: Preferencia): Formato[] {
  const f = FORMATO_DE[p]
  return [f, ...formatos.filter((x) => x !== f)]
}
